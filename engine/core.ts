/**
 * Building blocks shared by every slice in engine/slices/. A slice pairs each
 * of its commands with a payload validator (`validate`), a permission rule
 * (`allowed`) and a handler (`apply`).
 */
import { isStoryteller, isSystem, seatExists, seatOf } from "./state.ts";
import type { Actor, Effect, GameState, MemberId, SeatId } from "./types.ts";
import {
  integer,
  literal,
  object,
  string,
  type Shape,
  type Validator,
} from "./validate.ts";

/** Thrown by `reject`; `apply` turns it into `{ ok: false, error }`. */
export class Rejected extends Error {}

/** Refuse the command. Nothing it changed on the draft is kept. */
export const reject = (message: string): never => {
  throw new Rejected(message);
};

/** Who may issue a command. */
export type Rule<C> = (state: GameState, actor: Actor, command: C) => boolean;

export interface Context<C> {
  draft: GameState; // a private copy; handlers mutate it freely
  actor: Actor;
  command: C;
  effects: Effect[];
}

/** What a command does. Call `reject("...")` for invalid input. */
export type Handler<C> = (ctx: Context<C>) => void;

export interface CommandSpec<C> {
  /**
   * Checks the untrusted command (`type` included) before anything else
   * runs. `Validator` is invariant, so this must produce exactly `C`: a
   * looser or stricter validator doesn't compile.
   */
  validate: Validator<C>;
  allowed: Rule<C>;
  apply: Handler<C>;
}

/**
 * A validator, a rule and a handler for every command in the union `C`, and
 * nothing else. Annotate each slice with it so the compiler enforces all three.
 */
export type Slice<C extends { type: string }> = {
  [T in C["type"]]: CommandSpec<Extract<C, { type: T }>>;
};

// ------------------------------------------------------ limits, validators

export const MAX_SEATS = 20;
/** Member names, seat labels and pronouns. */
export const MAX_NAME = 40;
/** Reminder text. */
export const MAX_TEXT = 2000;
/** Reminders on one seat. */
export const MAX_REMINDERS = 50;
/** Ids: members (account UUIDs), seats, roles, requests, editions. */
export const MAX_ID = 64;
export const ID_PATTERN = /^[A-Za-z0-9_-]+$/;

/** An id. `__proto__` fits the pattern but is never a valid id. */
export const validId: Validator<string> = string({
  min: 1,
  max: MAX_ID,
  pattern: ID_PATTERN,
  forbid: ["__proto__"],
});
export const validName: Validator<string> = string({ max: MAX_NAME });
export const seatIndex: Validator<number> = integer({
  min: 0,
  max: MAX_SEATS - 1,
});
export const alignment = literal(0, 1, 2);

/** The validator for a whole command: its `type` plus exactly these fields. */
export const command = <const T extends string, const S extends Shape>(
  type: T,
  fields: S,
) => object({ ...fields, type: literal(type) });

// ------------------------------------------------------------ shared rules

export const storyteller = (state: GameState, actor: Actor): boolean =>
  isStoryteller(state, actor);

export const system = (_state: GameState, actor: Actor): boolean =>
  isSystem(actor);

// ---------------------------------------------------------- handler helpers

export const requireSeat = (state: GameState, seat: SeatId): void => {
  if (!seatExists(state, seat)) reject(`unknown seat ${seat}`);
};

export const requireMember = (state: GameState, member: MemberId): void => {
  if (!Object.hasOwn(state.members, member)) reject(`unknown member ${member}`);
};

export const actorId = (actor: Actor): MemberId =>
  actor.kind === "member" ? actor.id : reject("a member is required");

/**
 * Empty a seat (the seat itself stays). Pronouns typed for the person who
 * sat there leave with them (#307), so the next person to claim the seat
 * doesn't inherit them.
 */
export const emptySeat = (state: GameState, seat: SeatId): void => {
  const s = state.public.seatsById[seat];
  if (s.occupant === null) return;
  s.occupant = null;
  s.pronouns = "";
};

/** Leave whatever seat the member occupies (the seat itself stays). */
export const vacate = (state: GameState, member: MemberId): void => {
  const seat = seatOf(state, member);
  if (seat) emptySeat(state, seat);
};
