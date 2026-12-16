import fc from "fast-check";
import type { GameCommand } from "../../../engine/slices/game.ts";
import { MEMBERS, SEATS, type Weighted } from "./shared.ts";

// An imported game replaces the seats and the grimoire. Its grimoire carries
// GRIM- and REM- markers like the grimoire commands; Travellers (public by
// design) use real ids. Occupants include non-players, who must be dropped.
const role = fc.oneof(
  fc.constantFrom(...SEATS).map((s) => `GRIM-import-${s}`),
  fc.constant("bureaucrat"),
);

const seat = (id: string) =>
  fc.record({
    id: fc.constant(id),
    label: fc.constantFrom("", "Dan"),
    pronouns: fc.constant(""),
    occupant: fc.option(fc.constantFrom(...MEMBERS), { nil: null }),
    isDead: fc.boolean(),
    ghostVoteUsed: fc.boolean(),
    hasTwoVotes: fc.boolean(),
    handRaised: fc.boolean(),
  });

/** Some of these seats, each with a value. */
const perSeat = <T>(ids: string[], value: (seat: string) => T) =>
  fc
    .subarray(ids, { maxLength: Math.min(2, ids.length) })
    .map((some) => Object.fromEntries(some.map((s) => [s, value(s)])));

const importGame: fc.Arbitrary<GameCommand> = fc
  .uniqueArray(fc.constantFrom(...SEATS), { maxLength: 5 })
  .chain((ids) =>
    fc.record({
      type: fc.constant("importGame" as const),
      script: fc.oneof(
        fc.record({ editionId: fc.constantFrom("tb", "bmr", "nope") }),
        fc.record({
          roles: fc.constant<string[]>(["washerwoman", "imp", "gunslinger"]),
          meta: fc.constant<Record<string, unknown>>({ name: "Imported" }),
        }),
      ),
      npcs: fc.constantFrom<string[]>(
        [],
        ["angel"],
        ["djinn", "djinn"],
        ["imp"],
      ),
      seats: fc.tuple(...ids.map(seat)),
      grimoire: fc.record({
        roles: fc.dictionary(
          fc.constantFrom(...ids, "s5"),
          fc.record({
            roleId: role,
            alignment: fc.constantFrom(0 as const, 1 as const, 2 as const),
          }),
          { maxKeys: 3 },
        ),
        reminders: perSeat(ids, (s) => [{ roleId: "x", text: `REM-${s}` }]),
        bluffs: fc.constant(["GRIM-import-bluff", null, null] as [
          string,
          null,
          null,
        ]),
        nightProgress: perSeat(ids, () => ({ "GRIM-import-night": true })),
      }),
    }),
  );

export const arbitraries: Weighted<GameCommand>[] = [
  { arbitrary: importGame, weight: 1 },
];
