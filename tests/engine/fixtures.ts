import { apply, createGame } from "../../engine/index.ts";
import type { Actor, Command, GameState } from "../../engine/index.ts";

export const SYSTEM: Actor = { kind: "system" };
export const as = (id: string): Actor => ({ kind: "member", id });

/** Apply or fail the test, for building fixtures. */
export function must(state: GameState, actor: Actor, command: Command) {
  const result = apply(state, actor, command);
  if (!result.ok) throw new Error(`${command.type}: ${result.error}`);
  return result.state;
}

/**
 * A storyteller "st", players p1..p3 seated in s1..s3, one empty seat s4,
 * and a spectator "spec".
 */
export function seatedGame(): GameState {
  let s = createGame();
  s = must(s, SYSTEM, {
    type: "addMember",
    member: { id: "st", kind: "storyteller", name: "Storyteller" },
  });
  for (const id of ["p1", "p2", "p3"]) {
    s = must(s, SYSTEM, {
      type: "addMember",
      member: { id, kind: "player", name: id },
    });
  }
  s = must(s, SYSTEM, {
    type: "addMember",
    member: { id: "spec", kind: "spectator", name: "Spectator" },
  });
  for (const name of ["Alice", "Bob", "Cara", "Dan"]) {
    s = must(s, as("st"), { type: "addSeat", name });
  }
  const [a, b, c] = s.public.seats;
  s = must(s, as("p1"), { type: "claimSeat", seat: a });
  s = must(s, as("p2"), { type: "claimSeat", seat: b });
  s = must(s, as("p3"), { type: "claimSeat", seat: c });
  return s;
}

export const seat = (state: GameState, index: number) =>
  state.public.seats[index];
