import fc from "fast-check";
import type { BansheeCommand } from "../../../engine/slices/banshee.ts";
import type { SeatCommand } from "../../../engine/slices/seats.ts";
import { seatArb } from "./shared.ts";

/**
 * A seat's second vote: the storyteller's own toggle (setTwoVotes), or the
 * Banshee killed by the Demon (#351), or undone, announced or not. One
 * generator for both, at the toggle's old weight, so the seeded searches in
 * the leak tests keep their mix of everything else.
 */
export const secondVoteArb: fc.Arbitrary<SeatCommand | BansheeCommand> = fc
  .record({
    banshee: fc.boolean(),
    seat: seatArb,
    on: fc.boolean(),
    announce: fc.boolean(),
  })
  .map(({ banshee, seat, on, announce }): SeatCommand | BansheeCommand =>
    banshee
      ? { type: "setBansheeKilled", seat, killed: on, announce }
      : { type: "setTwoVotes", seat, hasTwoVotes: on },
  );
