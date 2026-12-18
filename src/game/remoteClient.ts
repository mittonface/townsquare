/**
 * A live game on the server (the /v2/<session> protocol, engine/protocol.ts
 * and server/README.md). The server runs the engine; this client sends
 * commands as the joined member and shows the views it receives.
 *
 * Who we are comes from the account's session cookie, which the browser
 * sends with the WebSocket upgrade (ADR 0002): `join` only says the role.
 *
 * Connection lifecycle: open the socket, send `join`, wait for `welcome` and
 * the first `view`. A dropped connection is retried with exponential backoff,
 * except after a fatal close (4002 signed_out, 4005 not_storyteller,
 * 4006 account_deleted, 4007 session_ended, 4008 session_full), which
 * ends the client with `connection.error` set. An upgrade the server refuses
 * (no valid cookie: HTTP 401) looks like any failed connection to a browser,
 * so the client then asks `stillSignedIn()` and ends with "signed_out" if not.
 *
 * In a sandbox game (#248) the storyteller drives bots with `sandbox()` and
 * may view the game as one: the server then sends the bot's view, labelled
 * `viewingAs`, `me` is the bot, and `send` acts as the bot (so the whole
 * player UI works for it). `sendAsSelf` always acts as the joined member.
 */
import { shallowReadonly, shallowRef, type Ref } from "vue";
import {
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
  type NotifyEffect,
  type SandboxAction,
  type ServerMessage,
  type VoiceTokenError,
} from "../../engine/protocol.ts";
import type { GameClient, SendResult } from "./client.ts";
import { createAnalytics, type AnalyticsEffect } from "./analytics.ts";
import { deepFreeze, emptyView, playNotifySound } from "./clientShared.ts";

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

/** How many recent pongs the clock offset is chosen from. */
const CLOCK_SAMPLES = 6;

export interface ConnectionState {
  status: ConnectionStatus;
  /** The member we joined as, from `welcome` (kind may differ from `as` on a resume). */
  member: Member | null;
  /** Round-trip time of the last ping, in ms. */
  ping: number | null;
  /**
   * The server's clock minus ours, in ms (0 until the first pong): add it to
   * `Date.now()` for the server's time, to count down the storytellers'
   * timer (#245) as everyone else does. From the pongs' `now`, using the
   * recent one with the shortest round trip.
   */
  clockOffset: number;
  /**
   * An error code from engine/protocol.ts ERROR_CODES. Fatal ones
   * (signed_out, not_storyteller, account_deleted, session_ended) come with status
   * "closed"; "no_session"
   * (nobody is hosting yet) is retried and cleared once connected.
   */
  error: string | null;
  /** Reconnect attempts since the last successful join. */
  attempts: number;
  /** The server can mint voice tokens (from `welcome`). */
  voice: boolean;
}

/** A voice token for this member (see `RemoteGameClient.voiceToken`). */
export type VoiceTokenResult =
  | { ok: true; url: string; token: string; identity: string }
  | { ok: false; error: VoiceTokenError | "not_connected" };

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
  /**
   * Server base URL: "/" for the page's own origin (the default, see
   * `resolveServerUrl`), or e.g. "wss://example.com/". `v2/<session>` is
   * appended.
   */
  url: string;
  /** Session id: 1 to 10 letters or digits. */
  session: string;
  as: JoinAs;
  /**
   * Ask for a sandbox game (#248): only used if the session doesn't exist
   * yet, and only an allow-listed account may.
   */
  sandbox?: boolean;
  /**
   * The storyteller's Host (#281): a session that has ended starts afresh
   * under its id instead of failing with "session_ended". Sent only until
   * the first welcome: a reconnect after that, to a session that has ended
   * since, still ends with "session_ended".
   */
  host?: boolean;
  /**
   * Asked when a socket fails before it opens (the server refuses an upgrade
   * without a valid session cookie). Resolving false ends the client with
   * "signed_out"; true (or no function) retries as usual.
   */
  stillSignedIn?: () => Promise<boolean>;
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
  /**
   * Told of every `notify` for this member (muted or not), after the sound:
   * e.g. a storyteller's recall to the town square (#244).
   */
  onNotify?: (effect: NotifyEffect) => void;
  /** Reports an analytics event. Defaults to Google Analytics. */
  track?: (event: string, params: Record<string, unknown>) => void;
}

const FATAL_CLOSES: Record<number, string> = {
  [CLOSE_CODES.SIGNED_OUT]: ERROR_CODES.SIGNED_OUT,
  [CLOSE_CODES.NOT_STORYTELLER]: ERROR_CODES.NOT_STORYTELLER,
  [CLOSE_CODES.ACCOUNT_DELETED]: ERROR_CODES.ACCOUNT_DELETED,
  [CLOSE_CODES.SESSION_ENDED]: ERROR_CODES.SESSION_ENDED,
  [CLOSE_CODES.SESSION_FULL]: ERROR_CODES.SESSION_FULL,
  [CLOSE_CODES.SANDBOX_NOT_ALLOWED]: ERROR_CODES.SANDBOX_NOT_ALLOWED,
};

const FATAL_ERRORS: readonly string[] = Object.values(FATAL_CLOSES);

/** "ws://host:8001/" + "abc" -> "ws://host:8001/v2/abc" */
export function sessionUrl(base: string, session: string): string {
  return base.replace(/\/*$/, "/") + "v2/" + encodeURIComponent(session);
}

/**
 * The WebSocket base URL for a configured one: an absolute ws(s):// URL is
 * kept; a path ("/" by default) is resolved against the page, so the socket
 * goes to the page's own origin and carries its session cookie (wss:// on an
 * https:// page).
 */
export function resolveServerUrl(
  configured: string | undefined,
  page: { protocol: string; host: string },
): string {
  const url = configured || "/";
  if (/^wss?:\/\//i.test(url)) return url;
  const scheme = page.protocol === "https:" ? "wss:" : "ws:";
  return `${scheme}//${page.host}${url.startsWith("/") ? "" : "/"}${url}`;
}

interface Pending {
  resolve: (result: SendResult) => void;
  timer: ReturnType<typeof setTimeout>;
}

export class RemoteGameClient implements GameClient {
  readonly mode = "remote" as const;
  readonly view: Readonly<Ref<GameView>>;
  readonly me: Readonly<Ref<MemberId | null>>;
  /**
   * The bot whose view this is, in a sandbox game (#248); null while it is
   * our own (always, outside sandboxes).
   */
  readonly viewingAs: Readonly<Ref<MemberId | null>>;
  readonly connection: Readonly<Ref<Readonly<ConnectionState>>>;
  /**
   * Resolves when the first attempt has settled: joined (with a view), ended
   * by a fatal error, or failed and handed over to reconnecting. Never rejects.
   */
  readonly ready: Promise<void>;
  readonly session: string;

  readonly #view = shallowRef<GameView>(emptyView());
  readonly #me = shallowRef<MemberId | null>(null);
  readonly #viewingAs = shallowRef<MemberId | null>(null);
  /** The member we joined as (`welcome`), whoever's view we hold. */
  #self: MemberId | null = null;
  readonly #connection = shallowRef<ConnectionState>({
    status: "connecting",
    member: null,
    ping: null,
    clockOffset: 0,
    error: null,
    attempts: 0,
    voice: false,
  });
  readonly #options: RemoteGameClientOptions;
  readonly #backoff: Backoff;
  readonly #createSocket: (url: string) => SocketLike;
  readonly #now: () => number;
  readonly #random: () => number;
  readonly #pending = new Map<number, Pending>();
  readonly #voicePending = new Map<
    number,
    (result: VoiceTokenResult) => void
  >();
  readonly #analytics: (effect: AnalyticsEffect) => void;
  #socket: SocketLike | null = null;
  /** Whether the current socket ever opened (else the upgrade failed). */
  #opened = false;
  #welcomed = false;
  /**
   * Welcomed at least once (or the server doesn't know `host`): a later
   * join no longer hosts.
   */
  #hosted = false;
  /** The current socket's join asked to host (see `host`). */
  #hostSent = false;
  #nextCommandId = 1;
  #pingTimer: ReturnType<typeof setInterval> | null = null;
  #pingSentAt: number | null = null;
  /** Recent clock samples from pongs, newest last (see `clockOffset`). */
  #clockSamples: { rtt: number; offset: number }[] = [];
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
    this.viewingAs = shallowReadonly(this.#viewingAs);
    this.connection = shallowReadonly(this.#connection);
    this.ready = new Promise((resolve) => (this.#settle = resolve));
    this.#connect();
  }

  /**
   * Apply `command` as `me`: our member, or the bot we are viewing as in a
   * sandbox game (#248), as if it had sent it.
   */
  send(command: Command): Promise<SendResult> {
    const bot = this.#viewingAs.value;
    if (bot) return this.sandbox({ kind: "command", bot, command });
    return this.sendAsSelf(command);
  }

  /** Apply `command` as the member we joined as, whoever's view we hold. */
  sendAsSelf(command: Command): Promise<SendResult> {
    return this.#request({ t: "command", command });
  }

  /**
   * A sandbox game's storyteller drives its bots, or views the game as one
   * (#248). The server refuses it anywhere else.
   */
  sandbox(action: SandboxAction): Promise<SendResult> {
    return this.#request({ t: "sandbox", action });
  }

  /** Send a message answered with a `result`, and wait for it. */
  #request(
    message:
      | { t: "command"; command: Command }
      | { t: "sandbox"; action: SandboxAction },
  ): Promise<SendResult> {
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
        socket.send(JSON.stringify({ ...message, id }));
      } catch (e) {
        console.warn("Couldn't send a command", e);
        this.#finish(id, { ok: false, error: "couldn't reach the server" });
      }
    });
  }

  /**
   * Ask the server for a token to join this session's voice room as our
   * member. Never throws; fails with "not_connected" when the socket isn't
   * joined, and when the connection drops before the answer.
   */
  voiceToken(): Promise<VoiceTokenResult> {
    const socket = this.#socket;
    if (
      this.#disposed ||
      !socket ||
      !this.#welcomed ||
      socket.readyState !== OPEN
    ) {
      return Promise.resolve({ ok: false, error: "not_connected" });
    }
    const id = this.#nextCommandId++;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this.#voicePending.delete(id);
        resolve({ ok: false, error: "unavailable" });
      }, this.#options.commandTimeoutMs ?? 10_000);
      this.#voicePending.set(id, (result) => {
        clearTimeout(timer);
        resolve(result);
      });
      try {
        socket.send(JSON.stringify({ t: "voiceToken", id }));
      } catch {
        this.#finishVoice(id, { ok: false, error: "not_connected" });
      }
    });
  }

  #finishVoice(id: number, result: VoiceTokenResult) {
    // Find the waiter by scanning our own entries rather than indexing with
    // the server-supplied id, so a hostile id can only ever miss.
    for (const [key, resolve] of this.#voicePending) {
      if (key !== id) continue;
      this.#voicePending.delete(key);
      resolve(result);
      return;
    }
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

  #connect() {
    if (this.#disposed) return;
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
    this.#opened = false;
    this.#lastError = null;
    socket.onopen = () => {
      this.#opened = true;
      this.#join(socket);
    };
    socket.onmessage = (event) => this.#receive(event.data);
    socket.onclose = (event) => {
      if (this.#socket === socket) this.#dropped(event.code);
    };
    socket.onerror = () => {}; // a close event follows
  }

  #join(socket: SocketLike) {
    const host = !!this.#options.host && !this.#hosted;
    this.#hostSent = host;
    socket.send(
      JSON.stringify({
        t: "join",
        as: this.#options.as,
        ...(this.#options.sandbox ? { sandbox: true } : {}),
        ...(host ? { host: true } : {}),
      }),
    );
  }

  /** The socket closed (or is presumed dead) with `code`. */
  #dropped(code: number) {
    const socket = this.#socket;
    const opened = this.#opened;
    this.#socket = null;
    this.#welcomed = false;
    if (socket) detach(socket);
    this.#stopTimers();
    this.#failPending("lost the connection to the live game");
    if (this.#disposed) return;

    const fatal =
      FATAL_CLOSES[code] ??
      (this.#lastError && FATAL_ERRORS.includes(this.#lastError)
        ? this.#lastError
        : null);
    if (fatal) return this.#fatal(fatal);
    const { stillSignedIn } = this.#options;
    if (!opened && socket && stillSignedIn) {
      // refused during the upgrade: perhaps the session cookie is gone
      void stillSignedIn().then(
        (yes) =>
          yes ? this.#retry(code) : this.#fatal(ERROR_CODES.SIGNED_OUT),
        () => this.#retry(code),
      );
      return;
    }
    this.#retry(code);
  }

  /** Schedule the next attempt, backing off. */
  #retry(code: number) {
    if (this.#disposed) return;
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
      this.#connect();
    }, Math.round(delay));
    this.#settle();
  }

  #fatal(error: string) {
    if (this.#disposed) return;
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
        this.#self = message.me.id;
        this.#hosted = true;
        this.#me.value = message.me.id;
        this.#viewingAs.value = null;
        this.#update({ member: message.me, voice: !!message.voice });
        break;
      case "view": {
        // a bot's view in a sandbox game (#248): we are that bot until the
        // server sends our own again
        const as =
          typeof message.viewingAs === "string" ? message.viewingAs : null;
        this.#viewingAs.value = as;
        if (this.#self) this.#me.value = as ?? this.#self;
        this.#view.value = deepFreeze(message.view);
        if (!this.#welcomed && this.#me.value) {
          this.#welcomed = true;
          this.#update({ status: "connected", error: null, attempts: 0 });
          this.#startPing();
          this.#settle();
        }
        break;
      }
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
          message.effect.to === this.#me.value
        ) {
          if (!(this.#options.isMuted?.() ?? false)) {
            (this.#options.playSound ?? playNotifySound)();
          }
          this.#options.onNotify?.(message.effect);
        }
        break;
      case "voiceToken":
        if (typeof message.id === "number") {
          this.#finishVoice(
            message.id,
            message.ok
              ? {
                  ok: true,
                  url: message.url,
                  token: message.token,
                  identity: message.identity,
                }
              : { ok: false, error: message.error },
          );
        }
        break;
      case "pong":
        if (this.#pingSentAt !== null) {
          const received = this.#now();
          const rtt = received - this.#pingSentAt;
          this.#pingSentAt = null;
          this.#update({
            ping: rtt,
            ...this.#clockSample(message, rtt, received),
          });
        }
        break;
      case "error":
        if (
          message.code === ERROR_CODES.BAD_MESSAGE &&
          this.#hostSent &&
          !this.#welcomed &&
          this.#socket
        ) {
          // a server older than `host` (#281; during a deploy the app ships
          // first) refuses the join: join as before, without it
          this.#hosted = true;
          this.#join(this.#socket);
          break;
        }
        this.#lastError = message.code;
        if (message.code !== ERROR_CODES.BAD_MESSAGE) {
          // Server text goes in as arguments, never in the format string.
          console.warn("Live session error:", message.code, message.message);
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
    for (const id of [...this.#voicePending.keys()]) {
      this.#finishVoice(id, { ok: false, error: "not_connected" });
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

  /**
   * The offset to the server's clock from a pong: the server answered about
   * half a round trip ago. The sample with the shortest round trip among the
   * last few is the most accurate.
   */
  #clockSample(
    message: { now?: unknown },
    rtt: number,
    received: number,
  ): Partial<ConnectionState> {
    if (typeof message.now !== "number" || !Number.isFinite(message.now)) {
      return {};
    }
    const offset = Math.round(message.now + rtt / 2 - received);
    this.#clockSamples = [...this.#clockSamples, { rtt, offset }].slice(
      -CLOCK_SAMPLES,
    );
    const best = this.#clockSamples.reduce((a, b) => (b.rtt < a.rtt ? b : a));
    return { clockOffset: best.offset };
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
