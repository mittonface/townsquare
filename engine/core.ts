/**
 * Building blocks shared by every slice in engine/slices/. A slice pairs each
 * of its commands with a permission rule (`allowed`) and a handler (`apply`).
 */
import { isStoryteller, isSystem, seatExists, seatOf } from "./state.ts";
import type { Actor, Effect, GameState, MemberId, SeatId } from "./types.ts";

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
  allowed: Rule<C>;
  apply: Handler<C>;
}

/**
 * A rule and a handler for every command in the union `C`, and nothing else.
 * Annotate each slice with it so the compiler enforces both.
 */
export type Slice<C extends { type: string }> = {
  [T in C["type"]]: CommandSpec<Extract<C, { type: T }>>;
};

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
  if (!(member in state.members)) reject(`unknown member ${member}`);
};

export const actorId = (actor: Actor): MemberId =>
  actor.kind === "member" ? actor.id : reject("a member is required");

/** Leave whatever seat the member occupies (the seat itself stays). */
export const vacate = (state: GameState, member: MemberId): void => {
  const seat = seatOf(state, member);
  if (seat) state.public.seatsById[seat].occupant = null;
};
