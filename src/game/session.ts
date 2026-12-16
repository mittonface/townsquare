/**
 * Live-session lifecycle: hosting, joining and leaving a game on the server
 * (the /v2 protocol, see engine/protocol.ts and server/README.md).
 *
 * The app provides one SwitchableGameClient to every component. Hosting or
 * joining makes a RemoteGameClient the active client; leaving switches back
 * to the offline grimoire (the LocalGameClient), which is kept, saved, the
 * whole time. main.js sets this up with `configureSession()`; components call
 * `useSession()`.
 */
import { computed, ref, shallowRef, watch, type Ref } from "vue";
import { exportGame, type GameView } from "../../engine/index.ts";
import type { GameClient } from "./client.ts";
import { loadIdentity, type Identity } from "./identity.ts";
import type { StorageLike } from "./localClient.ts";
import {
  RemoteGameClient,
  type RemoteGameClientOptions,
} from "./remoteClient.ts";
import type { SwitchableGameClient } from "./switchableClient.ts";

export type SessionRole = "storyteller" | "player" | "spectator";

export interface SessionState {
  /** "local": the offline grimoire. "remote": connected (or connecting) to a live game. */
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
  /**
   * The last error, cleared on the next host or join. Fatal ones end the
   * session (back to local): "auth_failed", "not_storyteller",
   * "invalid_session" (a malformed id), "no_identity". "no_session" (nobody
   * is hosting that id yet) is shown while retrying, and cleared on joining.
   */
  error: string | null;
  /** Connected players in the live game (0 when local). */
  playerCount: number;
}

export interface JoinOptions {
  /** Display name for a new member. Defaults to "Storyteller" when hosting, else "". */
  name?: string;
}

export interface Session {
  readonly state: Readonly<Ref<SessionState>>;
  /** Host a new live game as storyteller (or resume hosting it). */
  host(sessionId: string, options?: JoinOptions): Promise<void>;
  /** Join an existing live game as a player (or spectator). */
  join(
    sessionId: string,
    as?: Exclude<SessionRole, "storyteller">,
    options?: JoinOptions,
  ): Promise<void>;
  /** Leave the live game and return to the local grimoire. */
  leave(): Promise<void>;
  /** The link players open to join (e.g. "https://…/#abc123"), or null when local. */
  shareUrl(): string | null;
  /**
   * Join the session in the page's `#<session>` hash, if any (on load). As
   * storyteller if this browser was hosting it, else as a player.
   */
  resumeFromUrl(): Promise<void>;
}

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
  /** The offline grimoire to return to. */
  local: GameClient;
  /** The server's base URL (VITE_WS_URL), e.g. "wss://clocktower.live:8001/". */
  url: string;
  /** Holds the identity and the resumable session. Defaults to localStorage. */
  storage?: StorageLike | null;
  /** Loads this browser's credential. Defaults to `loadIdentity(storage)`. */
  identity?: () => Promise<Identity>;
  location?: LocationLike;
  /** Sets the page's hash without a navigation ("" clears it). */
  setHash?: (hash: string) => void;
  /** Passed to every RemoteGameClient (sockets, timeouts, sound). */
  remote?: Partial<
    Omit<RemoteGameClientOptions, "url" | "session" | "identity" | "as">
  >;
}

const LOCAL_STATE: SessionState = Object.freeze({
  mode: "local",
  sessionId: null,
  role: null,
  connected: false,
  reconnecting: false,
  ping: null,
  error: null,
  playerCount: 0,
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

  let identity: Promise<Identity> | null = null;
  const loadId = () => {
    identity ??= (options.identity ?? (() => loadIdentity(storage)))();
    identity.catch(() => (identity = null)); // try again next time
    return identity;
  };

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
      error: c.error ?? base.value.error,
      playerCount: connectedPlayers(game.view.value),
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

  /** Drop the remote client (if any) and show the local grimoire. */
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

  async function start(raw: string, as: SessionRole, name: string) {
    const id = parseSessionId(raw);
    if (id === null) {
      if (remote.value) close(null);
      base.value = { sessionId: null, role: null, error: "invalid_session" };
      return;
    }
    close(null);
    // the offline grimoire, to seed a new live game with (it stays saved in
    // the LocalGameClient either way and comes back on leave())
    const local = game.view.value;
    const client = new RemoteGameClient({
      ...options.remote,
      url: options.url,
      session: id,
      identity: loadId,
      as,
      name,
    });
    remote.value = client;
    base.value = { sessionId: id, role: as, error: null };
    game.switchTo(client);
    save({ id, role: as });
    setHash(id);
    stopWatching = watch(
      () => client.connection.value.status,
      (status) => status === "closed" && ended(client),
      { flush: "sync" },
    );
    await client.ready;
    if (client.connection.value.status === "closed") return ended(client);
    // not awaited: host() resolves once connected; the import is sent first
    if (as === "storyteller") void seed(client, local);
  }

  /**
   * The server starts every session with an empty game. A host who arrives at
   * one (no seats yet) brings their local grimoire along: its script, seats
   * and grimoire (not the vote history). A game already under way is left
   * alone, e.g. when the host reloads the page.
   */
  async function seed(client: RemoteGameClient, local: GameView) {
    const live = client.view.value;
    if (!local.grimoire || !live.grimoire || live.public.seats.length) return;
    const result = await client.send({
      type: "importGame",
      ...exportGame(local),
    });
    if (!result.ok) {
      console.warn("Couldn't seed the live game from the grimoire", result);
    }
  }

  return {
    state,
    host: (sessionId, opts) =>
      start(sessionId, "storyteller", opts?.name ?? "Storyteller"),
    join: (sessionId, as = "player", opts) =>
      start(sessionId, as, opts?.name ?? ""),
    async leave() {
      if (!remote.value) return;
      close(null);
      save(null);
      setHash("");
    },
    shareUrl() {
      const id = remote.value && base.value.sessionId;
      return id ? location().href.split("#")[0] + "#" + id : null;
    },
    async resumeFromUrl() {
      const hash = location().hash.replace(/^#/, "");
      if (!hash) return;
      const id = parseSessionId(hash);
      const last = saved();
      const role = id && last?.id === id ? last.role : "player";
      if (role === "storyteller") return start(hash, role, "Storyteller");
      return start(hash, role, "");
    },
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
  leave: () => current.value?.leave() ?? Promise.resolve(),
  shareUrl: () => current.value?.shareUrl() ?? null,
  resumeFromUrl: () => current.value?.resumeFromUrl() ?? Promise.resolve(),
};

/**
 * The app's live session. Safe to call anywhere (no injection needed);
 * before `configureSession()` it reports local mode and host/join reject.
 */
export function useSession(): Session {
  return appSession;
}
