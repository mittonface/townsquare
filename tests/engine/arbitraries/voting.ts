import fc from "fast-check";
import type { VotingCommand } from "../../../engine/slices/voting.ts";
import { seatArb, type Weighted } from "./shared.ts";

// tickVote is only accepted from the system actor, which the leak test picks
// rarely, so it gets a high weight to get real locked votes into secret votes.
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
  {
    arbitrary: fc.record({
      type: fc.constant("startVote" as const),
      countdown: fc.boolean(),
    }),
    weight: 3,
  },
  { arbitrary: fc.constant({ type: "pauseVote" as const }), weight: 1 },
  { arbitrary: fc.constant({ type: "resumeVote" as const }), weight: 1 },
  { arbitrary: fc.constant({ type: "stopVote" as const }), weight: 1 },
  {
    arbitrary: fc.record({
      type: fc.constant("setVotingSpeed" as const),
      ms: fc.integer({ min: 0, max: 5000 }),
    }),
    weight: 1,
  },
  { arbitrary: fc.constant({ type: "tickVote" as const }), weight: 12 },
  {
    arbitrary: fc.record(
      {
        type: fc.constant("endNomination" as const),
        at: fc.integer({ min: 0, max: 2 ** 41 }),
        record: fc.boolean(),
      },
      { requiredKeys: ["type"] },
    ),
    weight: 3,
  },
];
