import fc from "fast-check";
import type { GrimoireCommand } from "../../../engine/slices/grimoire.ts";
import { seatArb, type Weighted } from "./shared.ts";

export const arbitraries: Weighted<GrimoireCommand>[] = [
  {
    arbitrary: fc.record(
      {
        type: fc.constant("assignRole" as const),
        seat: seatArb,
        roleId: seatArb.map((s) => `GRIM-${s}`),
        alignment: fc.constantFrom(0 as const, 1 as const, 2 as const),
      },
      { requiredKeys: ["type", "seat", "roleId"] },
    ),
    weight: 3,
  },
  {
    // the Matron (#349), whose rule ends players' private chats
    arbitrary: fc.record({
      type: fc.constant("assignRole" as const),
      seat: seatArb,
      roleId: fc.constant("matron"),
    }),
    weight: 4,
  },
  {
    // the Organ Grinder (#356), whose hidden rule makes votes secret
    arbitrary: fc.record({
      type: fc.constant("assignRole" as const),
      seat: seatArb,
      roleId: fc.constant("organgrinder"),
    }),
    weight: 3,
  },
  {
    // the Voudon (#350), whose rule changes who votes and the block
    arbitrary: fc.record({
      type: fc.constant("assignRole" as const),
      seat: seatArb,
      roleId: fc.constant("voudon"),
    }),
    weight: 2,
  },
  {
    // the Wraith (#354), whose hidden rule lets it watch night wakes
    arbitrary: fc.record({
      type: fc.constant("assignRole" as const),
      seat: seatArb,
      roleId: fc.constant("wraith"),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("addReminder" as const),
      seat: seatArb,
      reminder: seatArb.map((s) => ({ roleId: "x", text: `REM-${s}` })),
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("setAlignment" as const),
      seat: seatArb,
      alignment: fc.constantFrom(0 as const, 1 as const, 2 as const),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("setBluff" as const),
      index: fc.constantFrom(0 as const, 1 as const, 2 as const),
      roleId: fc.option(
        seatArb.map((s) => `GRIM-bluff-${s}`),
        { nil: null },
      ),
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("setNightResponded" as const),
      seat: seatArb,
      roleId: seatArb.map((s) => `GRIM-${s}`),
      responded: fc.boolean(),
    }),
    weight: 1,
  },
  { arbitrary: fc.constant({ type: "clearRoles" as const }), weight: 1 },
  { arbitrary: fc.constant({ type: "clearVoteHistory" as const }), weight: 1 },
  {
    arbitrary: fc.record({
      type: fc.constant("assignRoles" as const),
      roles: fc
        .uniqueArray(seatArb, { maxLength: 4 })
        .map((seats) =>
          Object.fromEntries(seats.map((s) => [s, `GRIM-bulk-${s}`])),
        ),
    }),
    weight: 2,
  },
];
