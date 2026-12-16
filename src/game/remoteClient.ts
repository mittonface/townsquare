/**
 * A live game on the server (the /v2/<session> protocol, engine/protocol.ts
 * and server/README.md). The server runs the engine; this client sends
 * commands as the joined member and shows the views it receives.
 *
 * Connection lifecycle: open the socket, send `join`, wait for `welcome` and
 * the first `view`. A dropped connection is retried with exponential backoff,
 * except after a fatal close (4002 auth_failed, 4005 not_storyteller), which
 * ends the client with `connection.error` set.
 */
import { shallowReadonly, shallowRef, type Ref } from "vue";
import {
  createGame,
  view as viewOf,
  type Command,
  type GameView,
  type Member,
  type MemberId,
} from "../../engine/index.ts";
import {
  CLOSE_CODES,
  ERROR_CODES,
  PROTOCOL_VERSION,
  type JoinAs,
  type ServerMessage,
} from "../../engine/protocol.ts";
import type { GameClient, SendResult } from "./client.ts";
import { createAnalytics, type AnalyticsEffect } from "./analytics.ts";
import type { Identity } from "./identity.ts";
import { deepFreeze, playNotifySound } from "./localClient.ts";

/** The part of the browser WebSocket the client uses (a fake in tests). */
export interface SocketLike {
  readonly readyState: number;
  send(data: string): void;
  close(code?: number, reason?: string): void;
  onopen: ((event: unknown) => void) | null;
  onmessage: ((event: { data: unknown }) => void) | null;
  onclose: ((event: { code: number; reason: string }) => void) | null;
  onerror: ((event: unknown) => void) | null;
}

const OPEN = 1;

export type ConnectionStatus =
  /** First attempt, not yet welcomed. */
  | "connecting"
  /** Welcomed and holding a view. */
  | "connected"
  /** Lost the connection (or never got one); a retry is scheduled or running. */
  | "reconnecting"
  /** Disposed, or ended by a fatal error. Won't reconnect. */
  | "closed";

export interface ConnectionState {
  status: ConnectionStatus;
  /** The member we joined as, from `welcome` (kind may differ from `as` on a resume). */
  member: Member | null;
  /** Round-trip time of the last ping, in ms. */
  ping: number | null;
  /**
   * An error code from engine/protocol.ts ERROR_CODES. Fatal ones
   * (auth_failed, not_storyteller, and "no_identity" if the browser can't
   * make a credential) come with status "closed"; "no_session" (nobody is
   * hosting yet) is retried and cleared once connected.
   */
  error: string | null;
  /** Reconnect attempts since the last successful join. */
  attempts: number;
}

export interface Backoff {
  /** Delay before the first retry. */
  initialMs: number;
  /** Cap on the delay. */
  maxMs: number;
  /** Each retry waits this much longer than the previous one. */
  factor: number;
  /** Randomise each delay by up to this fraction either way (0 to 1). */
  jitter: number;
}

export const DEFAULT_BACKOFF: Backoff = {
  initialMs: 1000,
  maxMs: 30_000,
  factor: 2,
  jitter: 0.2,
};

/** The server rate-limited us (4003): wait at least this long. */
export const RATE_LIMIT_WAIT_MS = 3000;

export interface RemoteGameClientOptions {
  /** Server base URL, e.g. "wss://clocktower.live:8001/". `v2/<session>` is appended. */
  url: string;
  /** Session id: 1 to 10 letters or digits. */
  session: string;
  /** The member credential, or a function that loads it (called once). */
  identity: Identity | (() => Promise<Identity>);
  as: JoinAs;
  /** Display name, used by the server only when the member is new. */
  name: string;
  /** Opens a socket. Defaults to the browser's WebSocket. */
  createSocket?: (url: string) => SocketLike;
  /** A command's `send` resolves with an error if no result arrives in time. */
  commandTimeoutMs?: number;
  /** How often to ping; a ping unanswered by the next one drops the connection. */
  pingIntervalMs?: number;
  backoff?: Partial<Backoff>;
  /** 0 to 1, for the jitter. Defaults to Math.random. */
  random?: () => number;
  now?: () => number;
  isMuted?: () => boolean;
  playSound?: () => void;
  /** Reports an analytics event. Defaults to Google Analytics. */
  track?: (event: string, params: Record<string, unknown>) => void;
}

const FATAL_CLOSES: Record<number, string> = {
  [CLOSE_CODES.AUTH_FAILED]: ERROR_CODES.AUTH_FAILED,
  [CLOSE_CODES.NOT_STORYTELLER]: ERROR_CODES.NOT_STORYTELLER,
};

/** The view shown before the first one arrives: an empty game, as a spectator. */
const emptyView = (): GameView => deepFreeze(viewOf(createGame(), null));

/** "ws://host:8001/" + "abc" -> "ws://host:8001/v2/abc" */
export function sessionUrl(base: string, session: string): string {
  return base.replace(/\/*$/, "/") + "v2/" + encodeURIComponent(session);
}

interface Pending {
  resolve: (result: SendResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class RemoteGameClient implements GameClient {
  readonly mode = "remote" as const;
  readonly view: Readonly<Ref<GameView>>;
  readonly me: Readonly<Ref<MemberId | null>>;
  readonly connection: Readonly<Ref<Readonly<ConnectionState>>>;
  /**
   * Resolves when the first attempt has settled: joined (with a view), ended
   * by a fatal error, or failed and handed over to reconnecting. Never rejects.
   */
  readonly ready: Promise<void>;
  readonly session: string;

  readonly #view = shallowRef<GameView>(emptyView());
  readonly #me = shallowRef<MemberId | null>(null);
  readonly #connection = shallowRef<ConnectionState>({
    status: "connecting",
    member: null,
    ping: null,
    error: null,
    attempts: 0,
  });
  readonly #options: RemoteGameClientOptions;
  readonly #backoff: Backoff;
  readonly #createSocket: (url: string) => SocketLike;
  readonly #now: () => number;
  readonly #random: () => number;
  readonly #pending = new Map<number, Pending>();
  readonly #analytics: (effect: AnalyticsEffect) => void;
  #identity: Identity | null = null;
  #socket: SocketLike | null = null;
  #welcomed = false;
  #nextCommandId = 1;
  #pingTimer: ReturnType<typeof setInterval> | null = null;
  #pingSentAt: number | null = null;
  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  #lastError: string | null = null;
  #disposed = false;
  #settle!: () => void;

  constructor(options: RemoteGameClientOptions) {
    this.#options = options;
    this.session = options.session;
    this.#backoff = { ...DEFAULT_BACKOFF, ...options.backoff };
    this.#createSocket =
      options.createSocket ??
      ((url) => new WebSocket(url) as unknown as SocketLike);
    this.#now = options.now ?? (() => Date.now());
    this.#random = options.random ?? Math.random;
    this.#analytics = createAnalytics({ track: options.track, now: this.#now });
    this.view = shallowReadonly(this.#view);
    this.me = shallowReadonly(this.#me);
    this.connection = shallowReadonly(this.#connection);
    this.ready = new Promise((resolve) => (this.#settle = resolve));
    void this.#connect();
  }

  send(command: Command): Promise<SendResult> {
    if (this.#disposed) {
      return Promise.resolve({ ok: false, error: "the game is closed" });
    }
    const socket = this.#socket;
    if (!socket || !this.#welcomed || socket.readyState !== OPEN) {
      return Promise.resolve({
        ok: false,
        error: "not connected to the live game",
      });
    }
    const id = this.#nextCommandId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.#pending.delete(id);
        resolve({ ok: false, error: "the server didn't answer in time" });
      }, this.#options.commandTimeoutMs ?? 10_000);
      this.#pending.set(id, { resolve, timer });
      try {
        socket.send(JSON.stringify({ t: "command", id, command }));
      } catch (e) {
        console.warn("Couldn't send a command", e);
        this.#finish(id, { ok: false, error: "couldn't reach the server" });
      }
    });
  }

  dispose(): void {
    if (this.#disposed) return;
    this.#disposed = true;
    this.#stopTimers();
    const socket = this.#socket;
    this.#socket = null;
    if (socket) {
      detach(socket);
      try {
        socket.close(1000, "Left the session");
      } catch {
        // already closed
      }
    }
    this.#failPending("the game is closed");
    this.#update({ status: "closed" });
    this.#settle();
  }

  // ------------------------------------------------------------ connecting

  async #connect() {
    if (this.#disposed) return;
    if (!this.#identity) {
      const { identity } = this.#options;
      try {
        this.#identity =
          typeof identity === "function" ? await identity() : identity;
      } catch (e) {
        console.error("Couldn't create a live session identity", e);
        return this.#fatal("no_identity");
      }
      if (this.#disposed) return;
    }
    let socket: SocketLike;
    try {
      socket = this.#createSocket(
        sessionUrl(this.#options.url, this.#options.session),
      );
    } catch (e) {
      console.warn("Couldn't open the live session socket", e);
      return this.#dropped(1006);
    }
    this.#socket = socket;
    this.#welcomed = false;
    this.#lastError = null;
    socket.onopen = () => this.#join(socket);
    socket.onmessage = (event) => this.#receive(event.data);
    socket.onclose = (event) => {
      if (this.#socket === socket) this.#dropped(event.code);
    };
    socket.onerror = () => {}; // a close event follows
  }

  #join(socket: SocketLike) {
    const { id, secret } = this.#identity!;
    socket.send(
      JSON.stringify({
        t: "join",
        member: { id, secret, name: this.#options.name },
        as: this.#options.as,
      }),
    );
  }

  /** The socket closed (or is presumed dead) with `code`. */
  #dropped(code: number) {
    const socket = this.#socket;
    this.#socket = null;
    this.#welcomed = false;
    if (socket) detach(socket);
    this.#stopTimers();
    this.#failPending("lost the connection to the live game");
    if (this.#disposed) return;

    const fatal =
      FATAL_CLOSES[code] ??
      (this.#lastError === ERROR_CODES.AUTH_FAILED ||
      this.#lastError === ERROR_CODES.NOT_STORYTELLER
        ? this.#lastError
        : null);
    if (fatal) return this.#fatal(fatal);

    const attempts = this.#connection.value.attempts;
    let delay = Math.min(
      this.#backoff.maxMs,
      this.#backoff.initialMs * this.#backoff.factor ** attempts,
    );
    delay *= 1 + this.#backoff.jitter * (this.#random() * 2 - 1);
    if (code === CLOSE_CODES.RATE_LIMITED) {
      delay = Math.max(delay, RATE_LIMIT_WAIT_MS);
    }
    this.#update({
      status: "reconnecting",
      attempts: attempts + 1,
      error:
        code === CLOSE_CODES.NO_SESSION
          ? ERROR_CODES.NO_SESSION
          : this.#connection.value.error,
    });
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = null;
      void this.#connect();
    }, Math.round(delay));
    this.#settle();
  }

  #fatal(error: string) {
    this.#disposed = true;
    this.#stopTimers();
    this.#update({ status: "closed", error });
    this.#settle();
  }

  // ------------------------------------------------------------- messages

  #receive(data: unknown) {
    let message: ServerMessage;
    try {
      message = JSON.parse(String(data));
    } catch {
      console.warn("Dropped a malformed message from the server");
      return;
    }
    switch (message.t) {
      case "welcome":
        if (message.protocol !== PROTOCOL_VERSION) {
          console.warn(
            `Server protocol ${message.protocol}, client ${PROTOCOL_VERSION}`,
          );
        }
        this.#me.value = message.me.id;
        this.#update({ member: message.me });
        break;
      case "view":
        this.#view.value = deepFreeze(message.view);
        if (!this.#welcomed && this.#me.value) {
          this.#welcomed = true;
          this.#update({ status: "connected", error: null, attempts: 0 });
          this.#startPing();
          this.#settle();
        }
        break;
      case "result":
        if (typeof message.id === "number") {
          this.#finish(
            message.id,
            message.ok
              ? { ok: true }
              : { ok: false, error: message.error || "rejected" },
          );
        }
        break;
      case "effect":
        if (message.effect.type === "analytics") {
          this.#analytics(message.effect);
        } else if (
          message.effect.type === "notify" &&
          message.effect.to === this.#me.value &&
          !(this.#options.isMuted?.() ?? false)
        ) {
          (this.#options.playSound ?? playNotifySound)();
        }
        break;
      case "pong":
        if (this.#pingSentAt !== null) {
          this.#update({ ping: this.#now() - this.#pingSentAt });
          this.#pingSentAt = null;
        }
        break;
      case "error":
        this.#lastError = message.code;
        if (message.code !== ERROR_CODES.BAD_MESSAGE) {
          console.warn(`Live session error: ${message.code}`, message.message);
        }
        break;
    }
  }

  #finish(id: number, result: SendResult) {
    const pending = this.#pending.get(id);
    if (!pending) return;
    this.#pending.delete(id);
    clearTimeout(pending.timer);
    pending.resolve(result);
  }

  #failPending(error: string) {
    for (const id of [...this.#pending.keys()]) {
      this.#finish(id, { ok: false, error });
    }
  }

  // ----------------------------------------------------------------- ping

  #startPing() {
    this.#ping();
    this.#pingTimer = setInterval(
      () => this.#ping(),
      this.#options.pingIntervalMs ?? 10_000,
    );
  }

  #ping() {
    const socket = this.#socket;
    if (!socket) return;
    if (this.#pingSentAt !== null) {
      // no pong for a whole interval: the connection is dead even if the
      // browser hasn't noticed yet
      try {
        socket.close(4000, "No pong");
      } catch {
        // already closing
      }
      return this.#dropped(1006);
    }
    this.#pingSentAt = this.#now();
    try {
      socket.send(JSON.stringify({ t: "ping" }));
    } catch {
      // a close event follows
    }
  }

  #stopTimers() {
    if (this.#pingTimer !== null) clearInterval(this.#pingTimer);
    if (this.#retryTimer !== null) clearTimeout(this.#retryTimer);
    this.#pingTimer = null;
    this.#retryTimer = null;
    this.#pingSentAt = null;
  }

  #update(patch: Partial<ConnectionState>) {
    this.#connection.value = { ...this.#connection.value, ...patch };
  }
}

function detach(socket: SocketLike) {
  socket.onopen = null;
  socket.onmessage = null;
  socket.onclose = null;
  socket.onerror = null;
}
