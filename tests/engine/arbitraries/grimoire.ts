import fc from "fast-check";
import type { GrimoireCommand } from "../../../engine/slices/grimoire.ts";
import { seatArb, type Weighted } from "./shared.ts";

export const arbitraries: Weighted<GrimoireCommand>[] = [
  {
    arbitrary: fc.record({
      type: fc.constant("assignRole" as const),
      seat: seatArb,
      roleId: seatArb.map((s) => `GRIM-${s}`),
    }),
    weight: 3,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("addReminder" as const),
      seat: seatArb,
      reminder: seatArb.map((s) => ({ roleId: "x", text: `REM-${s}` })),
    }),
    weight: 2,
  },
];
