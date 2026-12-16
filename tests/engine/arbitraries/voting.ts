import fc from "fast-check";
import type { VotingCommand } from "../../../engine/slices/voting.ts";
import { seatArb, type Weighted } from "./shared.ts";

export const arbitraries: Weighted<VotingCommand>[] = [
  {
    arbitrary: fc.record({
      type: fc.constant("nominate" as const),
      nominator: seatArb,
      nominee: seatArb,
    }),
    weight: 4,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("vote" as const),
      seat: seatArb,
      value: fc.constantFrom(0 as const, 1 as const),
    }),
    weight: 6,
  },
  { arbitrary: fc.constant({ type: "endNomination" as const }), weight: 3 },
];
