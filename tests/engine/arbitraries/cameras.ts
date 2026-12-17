import fc from "fast-check";
import type { CameraCommand } from "../../../engine/slices/cameras.ts";
import { memberArb, PLAYERS, type Weighted } from "./shared.ts";

export const arbitraries: Weighted<CameraCommand>[] = [
  {
    arbitrary: fc.record({
      type: fc.constant("setCamerasOff" as const),
      off: fc.boolean(),
    }),
    weight: 1,
  },
  {
    // mostly blocking players (anyone else is refused)
    arbitrary: fc.record({
      type: fc.constant("setCameraBlocked" as const),
      member: fc.oneof(
        { arbitrary: fc.constantFrom(...PLAYERS), weight: 3 },
        { arbitrary: memberArb, weight: 1 },
      ),
      blocked: fc.oneof(
        { arbitrary: fc.constant(true), weight: 3 },
        { arbitrary: fc.constant(false), weight: 1 },
      ),
    }),
    weight: 1,
  },
];
