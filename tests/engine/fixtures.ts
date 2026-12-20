import {
  apply,
  checkInvariants,
  checkTransition,
  createGame,
} from "../../engine/index.ts";
import type { Actor, Command, GameState } from "../../engine/index.ts";

export const SYSTEM: Actor = { kind: "system" };
export const as = (id: string): Actor => ({ kind: "member", id });

/** Apply or fail the test, for building fixtures. */
export function must(state: GameState, actor: Actor, command: Command) {
  const result = apply(state, actor, command);
  if (!result.ok) throw new Error(`${command.type}: ${result.error}`);
  return result.state;
}

/** Apply each step or fail the test, checking the invariants after every one. */
export function run(state: GameState, ...steps: [Actor, Command][]) {
  return steps.reduce((s, [actor, command]) => {
    const next = must(s, actor, command);
    const problems = [
      ...checkInvariants(next),
      ...checkTransition(s, next, command, actor),
    ];
    if (problems.length) {
      throw new Error(`${command.type}: ${problems.join("; ")}`);
    }
    return next;
  }, state);
}

/** Apply a command that must be refused, failing the test if it isn't. Returns the error. */
export function refused(state: GameState, actor: Actor, command: Command) {
  const result = apply(state, actor, command);
  if (result.ok) throw new Error(`${command.type} should be refused`);
  return result.error;
}

/** A command from someone, or a guided step that picks its target from the state (or skips). */
export type Step =
  | [Actor, Command]
  | ((state: GameState) => [Actor, Command] | null);

/**
 * Play random steps from `start`, skipping refused ones. Every accepted state must satisfy
 * the invariants; `each` sees it with the state before and the step that made it.
 */
export function play(
  start: GameState,
  steps: Step[],
  each?: (next: GameState, prev: GameState, step: [Actor, Command]) => void,
): GameState {
  let state = start;
  for (const step of steps) {
    const resolved = typeof step === "function" ? step(state) : step;
    if (!resolved) continue;
    const result = apply(state, resolved[0], resolved[1]);
    if (!result.ok) continue;
    const problems = [
      ...checkInvariants(result.state),
      ...checkTransition(state, result.state, resolved[1], resolved[0]),
    ];
    if (problems.length) {
      throw new Error(`${resolved[1].type}: ${problems.join("; ")}`);
    }
    each?.(result.state, state, resolved);
    state = result.state;
  }
  return state;
}

/**
 * A storyteller "st", players p1..p3 seated in s1..s3, one empty seat s4 (labelled "Dan"),
 * and a spectator "spec".
 */
export function seatedGame(): GameState {
  let s = createGame();
  s = must(s, SYSTEM, {
    type: "addMember",
    member: { id: "st", kind: "storyteller", name: "Storyteller" },
  });
  for (const [id, name] of [
    ["p1", "Alice"],
    ["p2", "Bob"],
    ["p3", "Cara"],
  ]) {
    s = must(s, SYSTEM, {
      type: "addMember",
      member: { id, kind: "player", name },
    });
  }
  s = must(s, SYSTEM, {
    type: "addMember",
    member: { id: "spec", kind: "spectator", name: "Spectator" },
  });
  s = must(s, as("st"), { type: "addSeats", count: 4 });
  const [a, b, c, d] = s.public.seats;
  s = must(s, as("st"), { type: "setSeatLabel", seat: d, label: "Dan" });
  s = must(s, as("p1"), { type: "claimSeat", seat: a });
  s = must(s, as("p2"), { type: "claimSeat", seat: b });
  s = must(s, as("p3"), { type: "claimSeat", seat: c });
  return s;
}

export const seat = (state: GameState, index: number) =>
  state.public.seats[index];
