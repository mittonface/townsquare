import fc from "fast-check";
import type { TellingCommand } from "../../../engine/slices/telling.ts";
import { PLAYERS, seatArb, type Weighted } from "./shared.ts";

export const arbitraries: Weighted<TellingCommand>[] = [
  { arbitrary: fc.constant({ type: "sendCharacters" as const }), weight: 2 },
  {
    arbitrary: fc.record({
      type: fc.constant("tellPlayer" as const),
      member: fc.constantFrom(...PLAYERS, "spec", "nobody"),
      roleId: fc.option(
        seatArb.map((s) => `GRIM-told-${s}`),
        { nil: null },
      ),
    }),
    weight: 2,
  },
  { arbitrary: fc.constant({ type: "clearTold" as const }), weight: 1 },
  // the Grimoire shown to one player (#353)
  {
    arbitrary: fc.record({
      type: fc.constantFrom("showGrimoire" as const, "hideGrimoire" as const),
      seat: seatArb,
    }),
    weight: 3,
  },
  { arbitrary: fc.constant({ type: "closeGrimoire" as const }), weight: 1 },
];
