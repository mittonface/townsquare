import fc from "fast-check";
import type { SeatCommand } from "../../../engine/slices/seats.ts";
import { seatArb, type Weighted } from "./shared.ts";

export const arbitraries: Weighted<SeatCommand>[] = [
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
  {
    arbitrary: fc.record({
      type: fc.constant("removeSeat" as const),
      seat: seatArb,
    }),
    weight: 1,
  },
];
