import fc from "fast-check";
import type { ScriptCommand } from "../../../engine/slices/script.ts";
import type { Weighted } from "./shared.ts";

// Script data is public. These commands change what everyone sees (the
// script, the Fabled/Loric in play, and which seats show a Traveller), so the
// leak tests send them between grimoire commands. Custom roles use plain ids:
// a custom Traveller's id is public by design, so it must not be a GRIM- marker.
const roleIds = ["washerwoman", "imp", "beggar", "gunslinger", "spy", "damsel"];
const npcIds = [
  "sentinel",
  "djinn",
  "angel",
  "bootlegger",
  "hindu",
  "godofug", // the Ug hat (#359)
  "custom",
];

const customRole = fc.record({
  id: fc.constantFrom("custom", "wanderer", "brew"),
  name: fc.constant("Custom"),
  ability: fc.constant("x"),
  team: fc.constantFrom("townsfolk", "traveler", "fabled", "demon", "nope"),
});

export const arbitraries: Weighted<ScriptCommand>[] = [
  {
    arbitrary: fc.record({
      type: fc.constant("setEdition" as const),
      editionId: fc.constantFrom("tb", "bmr", "snv", "nope"),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("loadScript" as const),
      roles: fc.array(fc.oneof(fc.constantFrom(...roleIds), customRole), {
        maxLength: 6,
      }),
      meta: fc.constant({}),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      type: fc.constantFrom("addNpc" as const, "removeNpc" as const),
      roleId: fc.constantFrom(...npcIds),
    }),
    weight: 1,
  },
];
