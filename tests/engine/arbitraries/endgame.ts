import fc from "fast-check";
import type { EndgameCommand } from "../../../engine/slices/endgame.ts";
import { seatArb, type Weighted } from "./shared.ts";

export const arbitraries: Weighted<EndgameCommand>[] = [
  { arbitrary: fc.constant({ type: "revealGrimoire" as const }), weight: 1 },
  {
    arbitrary: fc.record({
      type: fc.constant("revealSeat" as const),
      seat: seatArb,
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("endGame" as const),
      winner: fc.constantFrom("good" as const, "evil" as const),
    }),
    weight: 1,
  },
  { arbitrary: fc.constant({ type: "resetGame" as const }), weight: 1 },
];
