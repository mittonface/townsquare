import fc from "fast-check";
import type { StorytellerCommand } from "../../../engine/slices/storytellers.ts";
import { memberArb, type Weighted } from "./shared.ts";

export const arbitraries: Weighted<StorytellerCommand>[] = [
  {
    arbitrary: fc.record({
      type: fc.constant("requestPromotion" as const),
      member: memberArb,
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("respondToPromotion" as const),
      request: fc.constantFrom("r5", "r6", "r7", "r8"),
      accept: fc.boolean(),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("removeStoryteller" as const),
      member: memberArb,
    }),
    weight: 1,
  },
  { arbitrary: fc.constant({ type: "stepDown" as const }), weight: 1 },
];
