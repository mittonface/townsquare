/**
 * The live session wire protocol (`/v2/<session>`), shared by the server and
 * the browser. Every message is one JSON object with a `t` (type) field.
 * See server/README.md for the full description and the identity rules.
 *
 * Pure: no I/O. The server validates incoming messages with
 * `parseClientMessage`; the engine validates the commands themselves.
 */
import type { Command, Effect, GameView, Member, MemberId } from "./types.ts";

/** Bumped on incompatible changes; sent in `welcome`. */
export const PROTOCOL_VERSION = 1;

/** The role someone asks to join as. Existing members keep their own kind. */
export type JoinAs = "storyteller" | "player" | "spectator";

/** A client-chosen id that ties a `result` to its `command`. */
export type CommandId = string | number;

// ------------------------------------------------------------ client -> server

export type ClientMessage =
  /**
   * The first message on a socket. `id` and `secret` are today's player
   * credentials: id = "__s_" + base64url(SHA-256(pepper + secret)). `name`
   * is used only when the member is new.
   */
  | {
      t: "join";
      member: { id: MemberId; secret: string; name: string };
      as: JoinAs;
    }
  /** Apply a command as the joined member. Answered with a `result`. */
  | { t: "command"; id: CommandId; command: Command }
  /** Keep-alive and latency check. Answered with a `pong`. */
  | { t: "ping" };

// ------------------------------------------------------------ server -> client

/** Forwarded only to the member it names (`effect.to`). */
export type NotifyEffect = Extract<Effect, { type: "notify" }>;
/**
 * Forwarded only to the socket whose command caused it, so the browser that
 * acted reports it (and adds day and night lengths from its own clock).
 */
export type AnalyticsEffect = Extract<Effect, { type: "analytics" }>;

export type ServerMessage =
  /** The join succeeded. A `view` follows. */
  | { t: "welcome"; protocol: number; session: string; me: Member }
  /** The receiver's own view, after joining and after every change. */
  | { t: "view"; view: GameView }
  /** The outcome of one of the receiver's commands. */
  | { t: "result"; id: CommandId; ok: true }
  | { t: "result"; id: CommandId; ok: false; error: string }
  /** Something the receiver should be told about (e.g. a character sent). */
  | { t: "effect"; effect: NotifyEffect | AnalyticsEffect }
  | { t: "pong" }
  /** A protocol error. Fatal ones are followed by a close with CLOSE_CODES. */
  | { t: "error"; code: ErrorCode; message: string };

export const ERROR_CODES = {
  /** Not JSON, or not a known message shape. The socket stays open. */
  BAD_MESSAGE: "bad_message",
  /** A command or second join before / after a successful join. */
  NOT_JOINED: "not_joined",
  ALREADY_JOINED: "already_joined",
  /** The id doesn't match the secret. Fatal. */
  AUTH_FAILED: "auth_failed",
  /** A player or spectator joined a session no storyteller has created. Fatal. */
  NO_SESSION: "no_session",
  /** A storyteller join by someone who isn't a storyteller there. Fatal. */
  NOT_STORYTELLER: "not_storyteller",
} as const;

export type ErrorCode = (typeof ERROR_CODES)[keyof typeof ERROR_CODES];

/**
 * WebSocket close codes (4001 was the old relay's duplicate host). Clients should
 * not reconnect automatically after AUTH_FAILED or NOT_STORYTELLER.
 */
export const CLOSE_CODES = {
  AUTH_FAILED: 4002,
  RATE_LIMITED: 4003,
  NO_SESSION: 4004,
  NOT_STORYTELLER: 4005,
} as const;

// ------------------------------------------------------------------ parsing

const MEMBER_ID = /^__s_[A-Za-z0-9_-]{43}$/;
const SECRET = /^[A-Za-z0-9_-]{1,128}$/;
const JOIN_AS: readonly string[] = ["storyteller", "player", "spectator"];
const MAX_NAME = 40;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const isCommandId = (v: unknown): v is CommandId =>
  (typeof v === "string" && v.length > 0 && v.length <= 64) ||
  (typeof v === "number" && Number.isFinite(v));

/**
 * Parse and shape-check a message from a client. Returns null for anything
 * malformed. A command is only checked to be an object with a string `type`;
 * the engine decides whether it exists and is allowed. Names are trimmed and
 * cut to 40 characters.
 */
export function parseClientMessage(text: string): ClientMessage | null {
  let msg: unknown;
  try {
    msg = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isObject(msg)) return null;
  switch (msg.t) {
    case "join": {
      const { member, as } = msg;
      if (!isObject(member) || typeof as !== "string" || !JOIN_AS.includes(as))
        return null;
      const { id, secret, name } = member;
      if (typeof id !== "string" || !MEMBER_ID.test(id)) return null;
      if (typeof secret !== "string" || !SECRET.test(secret)) return null;
      if (name !== undefined && typeof name !== "string") return null;
      return {
        t: "join",
        member: { id, secret, name: (name ?? "").trim().slice(0, MAX_NAME) },
        as: as as JoinAs,
      };
    }
    case "command": {
      const { id, command } = msg;
      if (!isCommandId(id)) return null;
      if (!isObject(command) || typeof command.type !== "string") return null;
      return { t: "command", id, command: command as Command };
    }
    case "ping":
      return { t: "ping" };
    default:
      return null;
  }
}
