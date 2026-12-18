import fc from "fast-check";
import type { MembershipCommand } from "../../../engine/slices/membership.ts";
import type { StorytellerCommand } from "../../../engine/slices/storytellers.ts";
import { memberArb, type Weighted } from "./shared.ts";

export const arbitraries: Weighted<StorytellerCommand | MembershipCommand>[] = [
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
  // claims: the storyteller drops out (the host's setConnected), the host
  // opens claims, someone claims. A claimer sees the whole grimoire, by design
  {
    arbitrary: fc.record({
      type: fc.constant("setConnected" as const),
      member: fc.constant("st"),
      connected: fc.boolean(),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.constantFrom(
      { type: "openStorytellerClaims" as const },
      { type: "closeStorytellerClaims" as const },
    ),
    weight: 1,
  },
  { arbitrary: fc.constant({ type: "claimStoryteller" as const }), weight: 2 },
  // a storyteller's own hand (#277), then stepping down or leaving: a
  // spectator's id must never be left on show
  {
    arbitrary: fc.record({
      type: fc.constant("raiseStorytellerHand" as const),
      raised: fc.oneof(
        { arbitrary: fc.constant(true), weight: 3 },
        { arbitrary: fc.constant(false), weight: 1 },
      ),
    }),
    weight: 2,
  },
];
