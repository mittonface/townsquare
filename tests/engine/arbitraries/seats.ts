import fc from "fast-check";
import type { BansheeCommand } from "../../../engine/slices/banshee.ts";
import type { SeatCommand } from "../../../engine/slices/seats.ts";
import { secondVoteArb } from "./banshee.ts";
import { SEATS, seatArb, type Weighted } from "./shared.ts";

export const arbitraries: Weighted<SeatCommand | BansheeCommand>[] = [
  {
    arbitrary: fc.record(
      {
        type: fc.constant("addSeat" as const),
        label: fc.constantFrom("Dan", "", "  Eve "),
      },
      { requiredKeys: ["type"] },
    ),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("addSeats" as const),
      count: fc.integer({ min: 0, max: 3 }),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("setSeatCount" as const),
      count: fc.integer({ min: 0, max: 6 }),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("setSeatLabel" as const),
      seat: seatArb,
      label: fc.constantFrom("Dan", "", "  Eve "),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("claimSeat" as const),
      seat: fc.option(seatArb, { nil: null }),
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("setDead" as const),
      seat: seatArb,
      isDead: fc.boolean(),
    }),
    weight: 1,
  },
  // during a nomination this is a vote (#291), so it weighs like `vote`
  {
    arbitrary: fc.record({
      type: fc.constant("raiseHand" as const),
      seat: seatArb,
      raised: fc.boolean(),
    }),
    weight: 4,
  },
  {
    arbitrary: fc.record(
      {
        type: fc.constant("removeSeat" as const),
        seat: seatArb,
        unseat: fc.boolean(),
      },
      { requiredKeys: ["type", "seat"] },
    ),
    weight: 1,
  },
  { arbitrary: fc.constant({ type: "removeEmptySeat" as const }), weight: 1 },
  {
    arbitrary: fc.record({
      type: fc.constant("moveSeat" as const),
      seat: seatArb,
      toIndex: fc.integer({ min: -1, max: 4 }),
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("swapSeats" as const),
      a: seatArb,
      b: seatArb,
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("randomizeSeats" as const),
      order: fc.shuffledSubarray(SEATS, { minLength: 0 }),
    }),
    weight: 2,
  },
  { arbitrary: fc.constant({ type: "clearSeats" as const }), weight: 1 },
  {
    arbitrary: fc.record({
      type: fc.constant("setPronouns" as const),
      seat: seatArb,
      pronouns: fc.constantFrom("she/her", "he/him", "they/them"),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("setGhostVoteUsed" as const),
      seat: seatArb,
      used: fc.boolean(),
    }),
    weight: 1,
  },
  // setTwoVotes, or the Banshee killed by the Demon (#351)
  { arbitrary: secondVoteArb, weight: 1 },
  {
    // the Ug hat (#359) takes a seat or null, as marking one does
    arbitrary: fc.record({
      type: fc.constantFrom("markSeat" as const, "setUgHat" as const),
      seat: fc.option(seatArb, { nil: null }),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("unseat" as const),
      seat: seatArb,
    }),
    weight: 1,
  },
  { arbitrary: fc.constant({ type: "lowerHands" as const }), weight: 1 },
];
