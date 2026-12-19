import fc from "fast-check";
import type { Actor, Command, GameState } from "../../../engine/index.ts";
import type { RoshamboCommand } from "../../../engine/slices/roshambo.ts";
import { as } from "../fixtures.ts";
import { seatArb, type Weighted } from "./shared.ts";

const choiceArb = fc.constantFrom(
  "rock" as const,
  "paper" as const,
  "scissors" as const,
);

export const arbitraries: Weighted<RoshamboCommand>[] = [
  {
    arbitrary: fc.record({
      type: fc.constant("startRoshambo" as const),
      a: seatArb,
      b: seatArb,
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("chooseRoshambo" as const),
      choice: choiceArb,
    }),
    weight: 3,
  },
  { arbitrary: fc.constant({ type: "endRoshambo" as const }), weight: 1 },
];

/** A storyteller starts a roshambo between two of the seated players. */
export const guidedStartStepArb = fc
  .tuple(fc.nat(), fc.nat())
  .map(([i, j]) => (state: GameState): [Actor, Command] | null => {
    const seated = state.public.seats.filter((s) => {
      const occupant = state.public.seatsById[s].occupant;
      return occupant && state.members[occupant]?.kind === "player";
    });
    const st = Object.values(state.members).find(
      (m) => m.kind === "storyteller",
    );
    if (seated.length < 2 || !st) return null;
    const a = seated[i % seated.length];
    const rest = seated.filter((s) => s !== a);
    const b = rest[j % rest.length];
    return [as(st.id), { type: "startRoshambo", a, b }];
  });

/**
 * A participant who hasn't chosen yet chooses: random actors rarely are one,
 * so the leak tests also send this to reach pending and revealed rounds.
 */
export const guidedRoshamboStepArb = fc
  .tuple(fc.constantFrom("a" as const, "b" as const), choiceArb)
  .map(([side, choice]) => (state: GameState): [Actor, Command] | null => {
    const r = state.public.roshambo;
    if (!r || r.winner !== null || r.chosen[side]) return null;
    return [as(r.players[side]), { type: "chooseRoshambo", choice }];
  });
