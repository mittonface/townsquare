/**
 * The live session wire protocol (`/v2/<session>`), shared by the server and
 * the browser. Every message is one JSON object with a `t` (type) field.
 * See server/README.md for the full description and the identity rules.
 *
 * Pure: no I/O. The server validates incoming messages with
 * `parseClientMessage`; the engine validates the commands themselves.
 */
import type { Command, Effect, GameView, Member, MemberId } from "./types.ts";
import { MAX_ID, MAX_SEATS } from "./core.ts";
import { isObject } from "./validate.ts";

/**
 * Bumped on incompatible changes; sent in `welcome`. 2: accounts (ADR 0002),
 * `join` carries no member credential.
 */
export const PROTOCOL_VERSION = 2;

/** The role someone asks to join as. Existing members keep their own kind. */
export type JoinAs = "storyteller" | "player" | "spectator";

/** A client-chosen id that ties a `result` to its `command`. */
export type CommandId = string | number;

/**
 * What the storyteller of a sandbox game (#248) asks of its bots. The server
 * refuses every one unless the session is a sandbox, the sender is one of
 * its storytellers and their account is allow-listed, and `bot` is a bot.
 *
 * - `addBots`: add `count` bots (players with names and built-in avatars)
 * - `command`: apply `command` as the bot, exactly as if it had sent it
 * - `connect`: mark the bot connected or disconnected
 * - `remove`: take the bot out of the game (its seat stays, empty)
 * - `viewAs`: receive the bot's view instead of your own (`bot: null`:
 *   your own again). Views then carry `viewingAs`
 */
export type SandboxAction =
  | { kind: "addBots"; count: number }
  | { kind: "command"; bot: MemberId; command: Command }
  | { kind: "connect"; bot: MemberId; connected: boolean }
  | { kind: "remove"; bot: MemberId }
  | { kind: "viewAs"; bot: MemberId | null };

/** Bots one sandbox game may have: a full table. */
export const MAX_BOTS = MAX_SEATS;

// ------------------------------------------------------------ client -> server

export type ClientMessage =
  /**
   * The first message on a socket. Who joins comes from the account the
   * socket was authenticated as during the upgrade (the session cookie, ADR
   * 0002): the member id is the account id and the name its display name.
   */
  | {
      t: "join";
      as: JoinAs;
      /**
       * Create the session as a sandbox game (#248): only for an
       * allow-listed account hosting a new session; ignored when the
       * session exists already. Refused with `sandbox_not_allowed`.
       */
      sandbox?: true;
      /**
       * The storyteller's Host (#281): a name whose session has ended
       * starts a fresh game under it, instead of `session_ended`. Only as
       * storyteller, and only from Host itself: a reconnect or a reload
       * leaves it out, so a game that ended isn't silently replaced.
       */
      host?: true;
    }
  /** Apply a command as the joined member. Answered with a `result`. */
  | { t: "command"; id: CommandId; command: Command }
  /** Keep-alive and latency check. Answered with a `pong`. */
  | { t: "ping" }
  /**
   * Ask for a token to join the session's voice room as the joined member
   * (#38). Answered with a `voiceToken`. Ask again after reconnecting or
   * when `view.voice.identity` or `canPublish` changes. `peek`: a token
   * for the Wraith's hidden, listen-only connection (#395,
   * `view.voice.peek`), refused (`not_allowed`) unless the member is a
   * Wraith listening in now.
   */
  | { t: "voiceToken"; id: CommandId; peek?: true }
  /** A sandbox game's storyteller drives its bots (#248). Answered with a `result`. */
  | { t: "sandbox"; id: CommandId; action: SandboxAction };

/**
 * A client message as the server parses it: a command is only an object
 * with a string `type` until `apply()` has validated it (the client is
 * untrusted), so it isn't typed as a `Command` here.
 */
export type ReceivedMessage =
  | Exclude<ClientMessage, { t: "command" } | { t: "sandbox" }>
  | { t: "command"; id: CommandId; command: Record<string, unknown> }
  | { t: "sandbox"; id: CommandId; action: ReceivedSandboxAction };

/** A sandbox action as the server parses it: its command isn't validated yet. */
export type ReceivedSandboxAction =
  | Exclude<SandboxAction, { kind: "command" }>
  | { kind: "command"; bot: MemberId; command: Record<string, unknown> };

// ------------------------------------------------------------ server -> client

/** Forwarded only to the member it names (`effect.to`). */
export type NotifyEffect = Extract<Effect, { type: "notify" }>;
/**
 * Forwarded only to the socket whose command caused it, so the browser that
 * acted reports it (and adds day and night lengths from its own clock).
 */
export type AnalyticsEffect = Extract<Effect, { type: "analytics" }>;

export type ServerMessage =
  /**
   * The join succeeded. A `view` follows. `voice`: the server can mint voice
   * tokens (LiveKit is configured); clients hide voice when false.
   */
  | {
      t: "welcome";
      protocol: number;
      session: string;
      me: Member;
      voice?: boolean;
    }
  /**
   * The receiver's own view, after joining and after every change that
   * changes it (#158: not for a change it can't see; `version` alone
   * doesn't count, so it may skip numbers).
   */
  | {
      t: "view";
      view: GameView;
      /**
       * A sandbox game's storyteller is seeing a bot's view (#248): this is
       * the bot's view, and `view.me` the bot. Absent otherwise.
       */
      viewingAs?: MemberId;
    }
  /** The outcome of one of the receiver's commands. */
  | { t: "result"; id: CommandId; ok: true }
  | { t: "result"; id: CommandId; ok: false; error: string }
  /** Something the receiver should be told about (e.g. a character sent). */
  | { t: "effect"; effect: NotifyEffect | AnalyticsEffect }
  /**
   * `now`: the server's clock (ms since the epoch) when it answered, so
   * clients can work out their offset to it and count down timers (#245)
   * the same as everyone else.
   */
  | { t: "pong"; now: number }
  /**
   * The answer to a `voiceToken` request, to the requester only: where to
   * connect, the token, and the identity it names (view.voice.identity).
   */
  | {
      t: "voiceToken";
      id: CommandId;
      ok: true;
      url: string;
      token: string;
      identity: string;
    }
  | { t: "voiceToken"; id: CommandId; ok: false; error: VoiceTokenError }
  /** A protocol error. Fatal ones are followed by a close with CLOSE_CODES. */
  | { t: "error"; code: ErrorCode; message: string };

export const ERROR_CODES = {
  /** Not JSON, or not a known message shape. The socket stays open. */
  BAD_MESSAGE: "bad_message",
  /** A command or second join before / after a successful join. */
  NOT_JOINED: "not_joined",
  ALREADY_JOINED: "already_joined",
  /**
   * The socket's auth session ended (signed out, or the password was changed
   * elsewhere). Fatal: the client goes back to the offline grimoire.
   */
  SIGNED_OUT: "signed_out",
  /** A player or spectator joined a session no storyteller has created. Fatal. */
  NO_SESSION: "no_session",
  /** A storyteller join by someone who isn't a storyteller there. Fatal. */
  NOT_STORYTELLER: "not_storyteller",
  /**
   * The socket's account was deleted; it has left every live game. Fatal:
   * the client goes back to the offline grimoire.
   */
  ACCOUNT_DELETED: "account_deleted",
  /**
   * The session closed for good: nobody was connected to it for the
   * server's SESSION_TTL (#145). Fatal: joining it again gets the same
   * answer, until a storyteller hosts the name again (`join` with `host`,
   * #281), which starts a fresh game under it.
   */
  SESSION_ENDED: "session_ended",
  /**
   * A new spectator joined a session that has as many as it allows (#158).
   * Fatal: the client says so; spectators already in it come back as usual.
   */
  SESSION_FULL: "session_full",
  /**
   * A sandbox game (#248) asked for by an account that isn't allow-listed.
   * Fatal.
   */
  SANDBOX_NOT_ALLOWED: "sandbox_not_allowed",
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

/**
 * Why a voice token was refused: the server has no LiveKit configured, the
 * socket hasn't joined, or minting failed.
 */
export type VoiceTokenError =
  | "voice_disabled"
  | "not_joined"
  | "unavailable"
  /** A `peek` token for someone who isn't a Wraith listening in (#395). */
  | "not_allowed";

/**
 * WebSocket close codes (4001 was the old relay's duplicate host). Clients should
 * not reconnect automatically after SIGNED_OUT, NOT_STORYTELLER,
 * ACCOUNT_DELETED, SESSION_ENDED or SESSION_FULL. An upgrade
 * without a valid session cookie never opens: it is refused with HTTP 401
 * (503 when the server has no accounts database).
 */
export const CLOSE_CODES = {
  SIGNED_OUT: 4002,
  RATE_LIMITED: 4003,
  NO_SESSION: 4004,
  NOT_STORYTELLER: 4005,
  ACCOUNT_DELETED: 4006,
  SESSION_ENDED: 4007,
  SESSION_FULL: 4008,
  SANDBOX_NOT_ALLOWED: 4009,
} as const;

// ------------------------------------------------------------------ parsing

const JOIN_AS: readonly string[] = ["storyteller", "player", "spectator"];

const isCommandId = (v: unknown): v is CommandId =>
  (typeof v === "string" && v.length > 0 && v.length <= 64) ||
  (typeof v === "number" && Number.isFinite(v));

/**
 * Parse and shape-check a message from a client. Returns null for anything
 * malformed. A command is only checked to be an object with a string `type`;
 * the engine decides whether it exists and is allowed. A `join` with any
 * field besides `t`, `as`, `sandbox` and `host` (e.g. the old `member`
 * credential) is refused: nobody can name the member they join as. So is
 * `host` with any `as` but storyteller.
 */
export function parseClientMessage(text: string): ReceivedMessage | null {
  let msg: unknown;
  try {
    msg = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(msg)) return null;
  switch (msg.t) {
    case "join": {
      const { as, sandbox, host } = msg;
      const fields = ["t", "as", "sandbox", "host"];
      if (Object.keys(msg).some((key) => !fields.includes(key))) return null;
      if (typeof as !== "string" || !JOIN_AS.includes(as)) return null;
      if (sandbox !== undefined && sandbox !== true) return null;
      if (host !== undefined && (host !== true || as !== "storyteller")) {
        return null;
      }
      return {
        t: "join",
        as: as as JoinAs,
        ...(sandbox ? { sandbox } : {}),
        ...(host ? { host } : {}),
      };
    }
    case "command": {
      const { id, command } = msg;
      if (!isCommandId(id)) return null;
      if (!isObject(command) || typeof command.type !== "string") return null;
      // only shaped like a command: apply() validates it
      return { t: "command", id, command };
    }
    case "ping":
      return { t: "ping" };
    case "voiceToken": {
      const { id, peek } = msg;
      if (!isCommandId(id)) return null;
      if (peek !== undefined && peek !== true) return null;
      return peek ? { t: "voiceToken", id, peek } : { t: "voiceToken", id };
    }
    case "sandbox": {
      const { id } = msg;
      if (!isCommandId(id)) return null;
      const action = parseSandboxAction(msg.action);
      return action && { t: "sandbox", id, action };
    }
    default:
      return null;
  }
}

const isMemberId = (v: unknown): v is MemberId =>
  typeof v === "string" && v.length > 0 && v.length <= MAX_ID;

/** Shape-check a sandbox action (#248); the server checks who may send it. */
function parseSandboxAction(action: unknown): ReceivedSandboxAction | null {
  if (!isObject(action)) return null;
  switch (action.kind) {
    case "addBots": {
      const { count } = action;
      if (!Number.isInteger(count)) return null;
      if ((count as number) < 1 || (count as number) > MAX_BOTS) return null;
      return { kind: "addBots", count: count as number };
    }
    case "command": {
      const { bot, command } = action;
      if (!isMemberId(bot)) return null;
      if (!isObject(command) || typeof command.type !== "string") return null;
      return { kind: "command", bot, command };
    }
    case "connect": {
      const { bot, connected } = action;
      if (!isMemberId(bot) || typeof connected !== "boolean") return null;
      return { kind: "connect", bot, connected };
    }
    case "remove": {
      const { bot } = action;
      return isMemberId(bot) ? { kind: "remove", bot } : null;
    }
    case "viewAs": {
      const { bot } = action;
      if (bot !== null && !isMemberId(bot)) return null;
      return { kind: "viewAs", bot };
    }
    default:
      return null;
  }
}
