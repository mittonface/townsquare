/**
 * Live-session lifecycle: hosting, joining and leaving a game on the server
 * (the /v2 protocol, see engine/protocol.ts and server/README.md).
 *
 * The app provides one SwitchableGameClient to every component. Hosting or
 * joining makes a RemoteGameClient the active client; leaving switches back
 * to a placeholder (an empty game that refuses commands, shown behind the
 * landing page). main.js sets this up with `configureSession()`; components
 * call `useSession()`.
 *
 * Live games need an account (ADR 0002): the browser's session cookie goes
 * with the WebSocket upgrade, and the server joins us as that account, with
 * its display name. Components ask the account store to sign in first.
 */
import { computed, ref, shallowRef, watch, type Ref } from "vue";
import {
  type Command,
  type GameView,
  type MemberId,
} from "../../engine/index.ts";
import type { SandboxAction } from "../../engine/protocol.ts";
import type { SendResult } from "./client.ts";
import type { GameClient } from "./client.ts";
import {
  RemoteGameClient,
  type RemoteGameClientOptions,
  type VoiceTokenResult,
} from "./remoteClient.ts";
import type { SwitchableGameClient } from "./switchableClient.ts";

/** The part of the Storage API the session uses (localStorage, or a fake in tests). */
export type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

/** Where the offline grimoire (removed) saved its game; dropped on load. */
const OLD_GAME_KEY = "townsquare.game.v1";

export type SessionRole = "storyteller" | "player" | "spectator";

export interface SessionState {
  /** "local": no live game (the landing page). "remote": connected (or connecting) to a live game. */
  mode: "local" | "remote";
  /** The session id while remote, else null. */
  sessionId: string | null;
  role: SessionRole | null;
  /** True once the server has welcomed us and sent the first view. */
  connected: boolean;
  /** True while trying to get back after a dropped connection. */
  reconnecting: boolean;
  /** Round-trip time to the server in ms, when known. */
  ping: number | null;
  /** The server's clock minus ours, in ms (0 until known): for the timer (#245). */
  clockOffset: number;
  /**
   * The last error, cleared on the next host or join. Fatal ones end the
   * session (back to local): "signed_out" (the account signed out, here or
   * by a password change elsewhere), "account_deleted" (the account was
   * deleted), "not_storyteller", "session_ended" (closed after nobody was
   * connected for the server's SESSION_TTL) and "invalid_session"
   * (a malformed id). "no_session" (nobody is hosting that id yet) is shown
   * while retrying, and cleared on joining.
   */
  error: string | null;
  /** The live game's server has voice chat (LiveKit configured). */
  voice: boolean;
  /**
   * In a sandbox game (#248), the bot whose view we are seeing (and acting
   * as); null otherwise. `role` stays our own.
   */
  viewingAs: MemberId | null;
}

export interface Session {
  readonly state: Readonly<Ref<SessionState>>;
  /**
   * Host a new live game as storyteller (or resume hosting it). A game
   * that ended under this id is replaced by a fresh one (#281). `sandbox`
   * (#248): create it as a sandbox game, for an allow-listed account.
   */
  host(sessionId: string, options?: { sandbox?: boolean }): Promise<void>;
  /** Join an existing live game as a player (or spectator). */
  join(
    sessionId: string,
    as?: Exclude<SessionRole, "storyteller">,
  ): Promise<void>;
  /**
   * Leave the live game and return to the landing page. `error` is kept
   * in the state (e.g. "signed_out" when the account signed out).
   */
  leave(error?: string): Promise<void>;
  /** The link players open to join (e.g. "https://…/#abc123"), or null when local. */
  shareUrl(): string | null;
  /**
   * A token for the live game's voice room (src/game/voice/); `peek`: the
   * Wraith's hidden, listen-only connection (#395).
   */
  voiceToken(options?: { peek?: boolean }): Promise<VoiceTokenResult>;
  /**
   * A sandbox game's storyteller drives its bots, or views as one (#248).
   * Refused by the server anywhere else.
   */
  sandbox(action: SandboxAction): Promise<SendResult>;
  /**
   * Apply a command as ourselves, even while viewing as a bot (the Bots
   * panel's storyteller commands, #248).
   */
  sendAsSelf(command: Command): Promise<SendResult>;
  /**
   * Join the session in the page's `#<session>` hash, if any (on load). As
   * storyteller if this browser was hosting it, else as a player.
   */
  resumeFromUrl(): Promise<void>;
  /**
   * The session id and role `resumeFromUrl()` would join, or null if the
   * page has no `#<session>`. Lets the app ask to sign in first.
   */
  pendingFromUrl(): { sessionId: string; role: SessionRole } | null;
}

/** The interim identity's keys (before accounts); removed on load. */
const OLD_IDENTITY_KEYS = ["playerId", "playerSecret"];

/** Where a hosted or joined session is remembered, to resume it on reload. */
export const SESSION_KEY = "townsquare.session.v1";

/**
 * A session id from what someone typed or pasted: an id, "#id" or a share
 * link. Ids are 1 to 10 letters or digits (case-insensitive). Null if invalid.
 */
export function parseSessionId(input: string): string | null {
  const id = (input.trim().split("#").pop() ?? "").toLowerCase();
  return /^[a-z0-9]{1,10}$/.test(id) ? id : null;
}

/** Connected players in a view. */
export const connectedPlayers = (view: GameView): number =>
  view.members.filter((m) => m.kind === "player" && m.connected).length;

export interface LocationLike {
  readonly href: string;
  readonly hash: string;
}

export interface SessionOptions {
  /** The client provided to components. */
  game: SwitchableGameClient;
  /** What to show when no live game is open (a placeholder client). */
  local: GameClient;
  /**
   * The server's WebSocket base URL, e.g. "ws://localhost:8080/" (the page's
   * own origin, see `resolveServerUrl`).
   */
  url: string;
  /** Holds the resumable session. Defaults to localStorage. */
  storage?: StorageLike | null;
  location?: LocationLike;
  /** Sets the page's hash without a navigation ("" clears it). */
  setHash?: (hash: string) => void;
  /** Passed to every RemoteGameClient (sockets, timeouts, sound). */
  remote?: Partial<Omit<RemoteGameClientOptions, "url" | "session" | "as">>;
}

const LOCAL_STATE: SessionState = Object.freeze({
  mode: "local",
  sessionId: null,
  role: null,
  connected: false,
  reconnecting: false,
  ping: null,
  clockOffset: 0,
  error: null,
  voice: false,
  viewingAs: null,
});

const defaultStorage = (): StorageLike | null => {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
};

const defaultSetHash = (hash: string) => {
  const url = window.location.href.split("#")[0] + (hash ? "#" + hash : "");
  window.history.replaceState(window.history.state, "", url);
};

interface Saved {
  id: string;
  role: SessionRole;
}

/** A session bound to the app's clients. Most code wants `useSession()`. */
export function createSession(options: SessionOptions): Session {
  const { game, local } = options;
  const storage =
    options.storage === undefined ? defaultStorage() : options.storage;
  const location = () => options.location ?? window.location;
  const setHash = options.setHash ?? defaultSetHash;

  // a new live game always starts blank: the offline grimoire is gone from
  // the app, so a game saved by an older version is dropped, not carried over
  try {
    storage?.removeItem(OLD_GAME_KEY);
  } catch {
    // nothing to clean up
  }

  // the interim identity is gone: accounts replaced it (ADR 0002 section 9)
  for (const key of OLD_IDENTITY_KEYS) {
    try {
      storage?.removeItem(key);
    } catch {
      // nothing to clean up
    }
  }

  const remote = shallowRef<RemoteGameClient | null>(null);
  /** What isn't derived from the remote client's connection. */
  const base = ref<{
    sessionId: string | null;
    role: SessionRole | null;
    error: string | null;
  }>({ sessionId: null, role: null, error: null });
  let stopWatching: (() => void) | null = null;

  const state = computed<SessionState>(() => {
    const client = remote.value;
    if (!client) return { ...LOCAL_STATE, error: base.value.error };
    const c = client.connection.value;
    return {
      mode: "remote",
      sessionId: base.value.sessionId,
      role: c.member?.kind ?? base.value.role,
      connected: c.status === "connected",
      reconnecting: c.status === "reconnecting",
      ping: c.ping,
      clockOffset: c.clockOffset,
      error: c.error ?? base.value.error,
      voice: c.voice,
      viewingAs: client.viewingAs.value,
    };
  });

  function save(value: Saved | null) {
    try {
      if (value) storage?.setItem(SESSION_KEY, JSON.stringify(value));
      else storage?.removeItem(SESSION_KEY);
    } catch (e) {
      console.warn("Couldn't save the live session", e);
    }
  }

  function saved(): Saved | null {
    try {
      const value = JSON.parse(storage?.getItem(SESSION_KEY) ?? "null");
      return value && typeof value.id === "string" ? value : null;
    } catch {
      return null;
    }
  }

  /** Drop the remote client (if any) and show the placeholder. */
  function close(error: string | null) {
    stopWatching?.();
    stopWatching = null;
    const client = remote.value;
    remote.value = null;
    game.switchTo(local);
    client?.dispose();
    base.value = { sessionId: null, role: null, error };
  }

  /** A fatal error ended `client`: go back to local, keep the error. */
  function ended(client: RemoteGameClient) {
    if (remote.value !== client) return;
    close(client.connection.value.error);
    save(null);
    setHash("");
  }

  async function start(
    raw: string,
    as: SessionRole,
    {
      sandbox = false,
      host = false,
    }: { sandbox?: boolean; host?: boolean } = {},
  ) {
    const id = parseSessionId(raw);
    if (id === null) {
      if (remote.value) close(null);
      base.value = { sessionId: null, role: null, error: "invalid_session" };
      return;
    }
    close(null);
    const client = new RemoteGameClient({
      ...options.remote,
      url: options.url,
      session: id,
      as,
      ...(sandbox ? { sandbox } : {}),
      ...(host ? { host } : {}),
    });
    remote.value = client;
    base.value = { sessionId: id, role: as, error: null };
    game.switchTo(client);
    save({ id, role: as });
    setHash(id);
    const stopStatus = watch(
      () => client.connection.value.status,
      (status) => status === "closed" && ended(client),
      { flush: "sync" },
    );
    // promoted, stepped down or claimed the storyteller role: resume as that
    // after a reload (joining as a storyteller one isn't is refused)
    const stopRole = watch(
      () => client.view.value.me?.kind,
      (kind) => {
        // a bot's view (#248) says nothing about our own role
        if (client.viewingAs.value) return;
        if (kind && remote.value === client) save({ id, role: kind });
      },
    );
    stopWatching = () => {
      stopStatus();
      stopRole();
    };
    await client.ready;
    if (client.connection.value.status === "closed") return ended(client);
  }

  /** The session in the page's hash, and the role to resume it as. */
  function fromUrl(): { sessionId: string; role: SessionRole } | null {
    const id = parseSessionId(location().hash.replace(/^#/, ""));
    if (!id) return null;
    const last = saved();
    return { sessionId: id, role: last?.id === id ? last.role : "player" };
  }

  return {
    state,
    // Host itself: a game that ended under this id starts afresh (#281)
    host: (sessionId, options) =>
      start(sessionId, "storyteller", { ...options, host: true }),
    join: (sessionId, as = "player") => start(sessionId, as),
    async leave(error) {
      if (!remote.value) {
        if (error) base.value = { ...base.value, error };
        return;
      }
      close(error ?? null);
      save(null);
      setHash("");
    },
    shareUrl() {
      const id = remote.value && base.value.sessionId;
      return id ? location().href.split("#")[0] + "#" + id : null;
    },
    voiceToken(options) {
      return (
        remote.value?.voiceToken(options) ??
        Promise.resolve({ ok: false, error: "not_connected" })
      );
    },
    sandbox(action) {
      return (
        remote.value?.sandbox(action) ??
        Promise.resolve({ ok: false, error: "not in a live game" })
      );
    },
    sendAsSelf(command) {
      return (
        remote.value?.sendAsSelf(command) ??
        Promise.resolve({ ok: false, error: "not in a live game" })
      );
    },
    async resumeFromUrl() {
      const hash = location().hash.replace(/^#/, "");
      if (!hash) return;
      const pending = fromUrl();
      return start(hash, pending?.role ?? "player");
    },
    pendingFromUrl: fromUrl,
  };
}

// ------------------------------------------------------- the app's session

const current = shallowRef<Session | null>(null);

/**
 * Set up the app's session (main.js, once). Replaces (and leaves) any
 * previous one. Returns it.
 */
export function configureSession(options: SessionOptions): Session {
  void current.value?.leave();
  current.value = createSession(options);
  return current.value;
}

const notConfigured = () =>
  Promise.reject(new Error("live sessions aren't set up (configureSession)"));

const appSession: Session = {
  state: computed(() => current.value?.state.value ?? LOCAL_STATE),
  host: (...args) => current.value?.host(...args) ?? notConfigured(),
  join: (...args) => current.value?.join(...args) ?? notConfigured(),
  leave: (error) => current.value?.leave(error) ?? Promise.resolve(),
  shareUrl: () => current.value?.shareUrl() ?? null,
  voiceToken: (options) =>
    current.value?.voiceToken(options) ??
    Promise.resolve({ ok: false, error: "not_connected" }),
  sandbox: (action) =>
    current.value?.sandbox(action) ??
    Promise.resolve({ ok: false, error: "not in a live game" }),
  sendAsSelf: (command) =>
    current.value?.sendAsSelf(command) ??
    Promise.resolve({ ok: false, error: "not in a live game" }),
  resumeFromUrl: () => current.value?.resumeFromUrl() ?? Promise.resolve(),
  pendingFromUrl: () => current.value?.pendingFromUrl() ?? null,
};

/**
 * The app's live session. Safe to call anywhere (no injection needed);
 * before `configureSession()` it reports local mode and host/join reject.
 */
export function useSession(): Session {
  return appSession;
}
