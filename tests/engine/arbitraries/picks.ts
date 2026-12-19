import fc from "fast-check";
import type { PickCommand } from "../../../engine/slices/picks.ts";
import { seatArb, type Weighted } from "./shared.ts";

// Pick votes are public, but they must still never break the invariants
// (a seat removed mid-vote, nightfall, a nomination) or throw. tickPick only
// works from the system actor, which is picked rarely: weighted up so the
// countdown really reaches its lock.
export const arbitraries: Weighted<PickCommand>[] = [
  {
    arbitrary: fc.oneof(
      fc.constant({ type: "startPick" as const, kind: "boomdandy" as const }),
      fc.record({
        type: fc.constant("startPick" as const),
        kind: fc.constantFrom("boomdandy" as const, "fiddler" as const),
        contenders: fc.array(seatArb, { maxLength: 2 }),
      }),
    ),
    weight: 3,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("pick" as const),
      seat: seatArb,
      target: fc.option(seatArb, { nil: null }),
    }),
    weight: 6,
  },
  { arbitrary: fc.constant({ type: "tickPick" as const }), weight: 8 },
  { arbitrary: fc.constant({ type: "endPick" as const }), weight: 1 },
];
