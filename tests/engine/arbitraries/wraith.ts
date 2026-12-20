import fc from "fast-check";
import type { Actor, Command, GameState } from "../../../engine/index.ts";
import type { WraithCommand } from "../../../engine/slices/wraith.ts";
import { as } from "../fixtures.ts";
import { seatArb, type Weighted } from "./shared.ts";

/**
 * The Wraith (#354). It comes into play through grimoire.ts's assignRole
 * generators; anyone may ask to open their eyes (only the Wraith, at night,
 * is let), and storytellers set the catch chance.
 */
const modeArb = fc.constantFrom(
  "closed" as const,
  "peek" as const,
  "open" as const,
);

export const arbitraries: Weighted<WraithCommand>[] = [
  {
    arbitrary: fc.record({
      type: fc.constant("setWraithMode" as const),
      mode: modeArb,
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("setWraithCatchChance" as const),
      chance: fc.integer({ min: 0, max: 100 }),
    }),
    weight: 1,
  },
];

const st = (state: GameState) =>
  Object.values(state.members).find((m) => m.kind === "storyteller");

/**
 * Bring a Wraith into play and the night on: a storyteller makes a seat
 * the Wraith (or another seat good or evil, so catches are rolled for some
 * wakes and not others), raises the catch chance so catches happen, or
 * makes it night.
 */
export const guidedSetupStepArb = fc
  .tuple(fc.nat(3), seatArb, fc.integer({ min: 20, max: 100 }))
  .map(
    ([what, seat, chance]) =>
      (state: GameState): [Actor, Command] | null => {
        const storyteller = st(state);
        if (!storyteller) return null;
        const actor = as(storyteller.id);
        switch (what) {
          case 0:
            return [actor, { type: "assignRole", seat, roleId: "wraith" }];
          case 1:
            return [actor, { type: "assignRole", seat, roleId: "imp" }];
          case 2:
            return [actor, { type: "setWraithCatchChance", chance }];
          default:
            return [actor, { type: "setPhase", time: "night" }];
        }
      },
  );

/** A player in a Wraith's seat opens, half-opens or closes their eyes. */
export const guidedModeStepArb = fc
  .tuple(fc.nat(), modeArb)
  .map(([i, mode]) => (state: GameState): [Actor, Command] | null => {
    const wraiths = state.public.seats
      .filter((seat) => state.grimoire.roles[seat]?.roleId === "wraith")
      .map((seat) => state.public.seatsById[seat].occupant)
      .filter((m): m is string => m !== null);
    if (!wraiths.length) return null;
    return [as(wraiths[i % wraiths.length]), { type: "setWraithMode", mode }];
  });
