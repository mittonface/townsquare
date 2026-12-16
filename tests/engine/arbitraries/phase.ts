import fc from "fast-check";
import type { PhaseCommand } from "../../../engine/slices/phase.ts";
import type { Weighted } from "./shared.ts";

export const arbitraries: Weighted<PhaseCommand>[] = [
  {
    arbitrary: fc.record({
      type: fc.constant("setPhase" as const),
      time: fc.constantFrom("day" as const, "night" as const),
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("setSetting" as const),
      key: fc.constantFrom("secretVote" as const, "twoVotesEnabled" as const),
      value: fc.boolean(),
    }),
    weight: 3,
  },
];
