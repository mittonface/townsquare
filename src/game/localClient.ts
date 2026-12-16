/**
 * The offline grimoire: the whole game lives in this browser. The local user
 * is the only storyteller; every command runs through the engine as that
 * member, and the state is saved to localStorage under a single key.
 */
import { shallowReadonly, shallowRef, type Ref } from "vue";
import {
  apply,
  createGame,
  normalizeState,
  view as viewOf,
  type Actor,
  type Command,
  type Effect,
  type GameState,
  type GameView,
  type MemberId,
} from "../../engine/index.ts";
import { COUNTDOWN_MS } from "../../engine/slices/voting.ts";
import { createAnalytics, type AnalyticsEffect } from "./analytics.ts";
import rolesNotifySound from "../assets/sounds/roles-notify.mp3";
import type { GameClient, SendResult } from "./client.ts";

/** The localStorage key holding `{ version: STORAGE_VERSION, state }`. */
export const STORAGE_KEY = "townsquare.game.v1";
export const STORAGE_VERSION = 1;

/** The member id of the local storyteller, created on first run. */
export const LOCAL_STORYTELLER: MemberId = "storyteller";

const SYSTEM: Actor = { kind: "system" };

/** The part of the Storage API the client uses (localStorage, or a fake in tests). */
export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export interface LocalGameClientOptions {
  /** Where to save the game. Defaults to window.localStorage; null disables saving. */
  storage?: StorageLike | null;
  /** Start from this state instead of the saved game (tests, fixtures). Not saved until it changes. */
  state?: GameState;
  /** Act as this member. Defaults to the local storyteller. */
  me?: MemberId;
  /** True while sounds are muted (the UI store's `isMuted`). */
  isMuted?: () => boolean;
  /** Plays the role notification sound. */
  playSound?: () => void;
  /** Reports an analytics event. */
  track?: (event: string, params: Record<string, unknown>) => void;
  /** Milliseconds now, for the day and night lengths. Defaults to Date.now. */
  now?: () => number;
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/**
 * A cheap shape check of a saved state, so data from an incompatible engine
 * version starts a fresh game instead of crashing a component later.
 */
export function isGameState(value: unknown): value is GameState {
  if (!isObject(value)) return false;
  const { members, public: pub, ballots, grimoire, told, notebooks } = value;
  return (
    typeof value.version === "number" &&
    typeof value.nextId === "number" &&
    isObject(members) &&
    isObject(pub) &&
    Array.isArray(pub.seats) &&
    isObject(pub.seatsById) &&
    pub.seats.every(
      (id) =>
        typeof id === "string" &&
        isObject((pub.seatsById as Record<string, unknown>)[id]),
    ) &&
    isObject(pub.script) &&
    isObject(pub.phase) &&
    isObject(pub.settings) &&
    Array.isArray(pub.npcs) &&
    isObject(ballots) &&
    isObject(grimoire) &&
    isObject(grimoire.roles) &&
    Array.isArray(grimoire.bluffs) &&
    Array.isArray(grimoire.voteHistory) &&
    isObject(told) &&
    isObject(notebooks) &&
    Array.isArray(value.requests) &&
    isObject(value.conversations) &&
    isObject(value.conversations.byId) &&
    Array.isArray(value.conversations.invites) &&
    Array.isArray(value.conversations.joinRequests) &&
    isObject(value.spectatorLocations)
  );
}

/** A new game with the local storyteller in it. */
export function freshLocalGame(me: MemberId = LOCAL_STORYTELLER): GameState {
  const result = apply(createGame(), SYSTEM, {
    type: "addMember",
    member: { id: me, kind: "storyteller", name: "Storyteller" },
  });
  if (!result.ok) throw new Error(result.error);
  return result.state;
}

/**
 * Read the saved game. Missing, unparseable or incompatible data (or a game
 * this member isn't a storyteller in) gives undefined; anything but
 * "missing" is also removed so it can't break the next load.
 */
export function loadGame(
  storage: StorageLike,
  me: MemberId,
): GameState | undefined {
  const raw = storage.getItem(STORAGE_KEY);
  if (raw === null) return undefined;
  try {
    const saved: unknown = JSON.parse(raw);
    // a game saved by an older engine gets the fields added since
    const state =
      isObject(saved) && isObject(saved.state)
        ? normalizeState(saved.state as unknown as GameState)
        : undefined;
    if (
      isObject(saved) &&
      saved.version === STORAGE_VERSION &&
      isGameState(state) &&
      state.members[me]?.kind === "storyteller"
    ) {
      viewOf(state, me); // throws on anything the shape check missed
      return state;
    }
  } catch {
    // fall through: corrupt
  }
  console.warn(`Dropping unreadable saved game "${STORAGE_KEY}"`);
  storage.removeItem(STORAGE_KEY);
  return undefined;
}

export function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

const defaultStorage = (): StorageLike | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

let notifyAudio: HTMLAudioElement | undefined;
/** Plays the role notification sound (shared with the remote client). */
export const playNotifySound = () => {
  try {
    notifyAudio ??= new Audio(rolesNotifySound);
    notifyAudio.currentTime = 0;
    notifyAudio.play().catch((err) => {
      console.warn("Couldn't play the notification sound", err);
    });
  } catch (err) {
    console.warn("Couldn't play the notification sound", err);
  }
};

export class LocalGameClient implements GameClient {
  readonly mode = "local" as const;
  readonly view: Readonly<Ref<GameView>>;
  readonly me: Readonly<Ref<MemberId | null>>;

  #state: GameState;
  readonly #me: MemberId;
  readonly #view = shallowRef<GameView>(null as unknown as GameView);
  readonly #storage: StorageLike | null;
  readonly #isMuted: () => boolean;
  readonly #playSound: () => void;
  readonly #analytics: (effect: AnalyticsEffect) => void;
  #timer: ReturnType<typeof setTimeout> | null = null;
  #disposed = false;

  constructor(options: LocalGameClientOptions = {}) {
    this.#me = options.me ?? LOCAL_STORYTELLER;
    this.#storage =
      options.storage === undefined ? defaultStorage() : options.storage;
    this.#isMuted = options.isMuted ?? (() => false);
    this.#playSound = options.playSound ?? playNotifySound;
    this.#analytics = createAnalytics(options);

    if (options.state) {
      this.#state = structuredClone(options.state);
    } else {
      const saved = this.#storage && loadGame(this.#storage, this.#me);
      this.#state = saved || freshLocalGame(this.#me);
      if (!saved) this.#save();
    }
    this.view = shallowReadonly(this.#view);
    this.me = shallowReadonly(shallowRef(this.#me));
    this.#render();
    this.#resumeVoteClock();
  }

  /** A deep copy of the whole state (for export, debugging and tests). */
  get state(): GameState {
    return structuredClone(this.#state);
  }

  send(command: Command): Promise<SendResult> {
    return Promise.resolve(this.act({ kind: "member", id: this.#me }, command));
  }

  /**
   * Apply a command as any actor, synchronously. The host uses it for
   * `system` commands (the vote clock); tests use it to act as other members.
   * Components use `send`.
   */
  act(actor: Actor, command: Command): SendResult {
    if (this.#disposed) return { ok: false, error: "the game is closed" };
    let result;
    try {
      result = apply(this.#state, actor, command);
    } catch (e) {
      console.error(`Engine error on ${command.type}`, e);
      return { ok: false, error: `couldn't ${command.type}` };
    }
    if (!result.ok) return { ok: false, error: result.error };
    this.#state = result.state;
    this.#save();
    this.#render();
    this.#run(result.effects);
    return { ok: true };
  }

  dispose(): void {
    this.#disposed = true;
    this.#clearTimer();
  }

  #render() {
    this.#view.value = deepFreeze(viewOf(this.#state, this.#me));
  }

  #save() {
    if (!this.#storage) return;
    try {
      this.#storage.setItem(
        STORAGE_KEY,
        JSON.stringify({ version: STORAGE_VERSION, state: this.#state }),
      );
    } catch (e) {
      console.error("Couldn't save the game", e);
    }
  }

  #run(effects: Effect[]) {
    for (const effect of effects) {
      switch (effect.type) {
        case "voteClock":
          if (effect.action === "schedule") this.#schedule(effect.afterMs);
          else this.#clearTimer();
          break;
        case "notify":
          if (effect.to === this.#me && !this.#isMuted()) this.#playSound();
          break;
        case "analytics":
          this.#analytics(effect);
          break;
      }
    }
  }

  /** One single-shot timer: a new schedule replaces the pending tick. */
  #schedule(afterMs: number) {
    this.#clearTimer();
    this.#timer = setTimeout(() => {
      this.#timer = null;
      this.act(SYSTEM, { type: "tickVote" });
    }, afterMs);
  }

  #clearTimer() {
    if (this.#timer !== null) clearTimeout(this.#timer);
    this.#timer = null;
  }

  /** A reload mid-vote lost the timer: start it again. */
  #resumeVoteClock() {
    const nomination = this.#state.public.nomination;
    if (nomination?.inProgress && !nomination.paused) {
      this.#schedule(
        nomination.countingDown ? COUNTDOWN_MS : nomination.speedMs,
      );
    }
  }
}
