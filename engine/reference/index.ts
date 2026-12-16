/**
 * Official reference data, typed and read-only: characters, editions, jinxes
 * and the global night sheet. The JSON files beside this module are synced
 * from upstream; keep their bytes as they are.
 *
 * The objects here are fresh copies, frozen, so nothing (not even the old
 * Vuex store, which mutates the raw JSON) can change them through the engine.
 *
 * The JSON imports carry `with { type: "json" }` so plain Node (the live
 * session server) can load them; Vite, Vitest and tsc accept it too.
 */
import editionsJSON from "./editions.json" with { type: "json" };
import jinxesJSON from "./jinxes.json" with { type: "json" };
import nightsheetJSON from "./nightsheet.json" with { type: "json" };
import rolesJSON from "./roles.json" with { type: "json" };
import type {
  EditionMeta,
  Jinx,
  RoleDefinition,
  RoleId,
  Team,
} from "../types.ts";

/** Normalise a character id: lower case, letters and digits only. */
export const clean = (id: string): string =>
  id.toLocaleLowerCase().replace(/[^a-z0-9]/g, "");

export const TEAMS: readonly Team[] = [
  "townsfolk",
  "outsider",
  "minion",
  "demon",
  "traveller",
  "fabled",
  "loric",
];

export const isTeam = (team: unknown): team is Team =>
  typeof team === "string" && (TEAMS as string[]).includes(team);

/** Entries in night order lists that aren't characters. */
export const NIGHT_MARKERS = ["dusk", "dawn", "minioninfo", "demoninfo"];
export type NightMarker = "dusk" | "dawn" | "minioninfo" | "demoninfo";

const deepFreeze = <T>(value: T): T => {
  if (value && typeof value === "object") {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
};

/** The global night order (role ids and night markers). */
export const nightSheet: {
  readonly firstNight: readonly string[];
  readonly otherNight: readonly string[];
} = deepFreeze(structuredClone(nightsheetJSON));

/** A role's position on the global night sheet; 0 if it doesn't act. */
export const globalNightPosition = (
  night: "firstNight" | "otherNight",
  id: string,
): number => nightSheet[night].indexOf(clean(id)) + 1;

type RawRole = (typeof rolesJSON)[number];

const toRole = (raw: RawRole): RoleDefinition => {
  const r = raw as Partial<RoleDefinition> & RawRole;
  const role: RoleDefinition = {
    id: r.id,
    name: r.name,
    team: r.team as Team,
    edition: r.edition,
    ability: r.ability,
    firstNight: globalNightPosition("firstNight", r.id),
    otherNight: globalNightPosition("otherNight", r.id),
    reminders: [...r.reminders],
    setup: r.setup,
  };
  if (r.flavor !== undefined) role.flavor = r.flavor;
  if (r.firstNightReminder !== undefined) {
    role.firstNightReminder = r.firstNightReminder;
  }
  if (r.otherNightReminder !== undefined) {
    role.otherNightReminder = r.otherNightReminder;
  }
  if (r.remindersGlobal !== undefined) {
    role.remindersGlobal = [...r.remindersGlobal];
  }
  if (r.special !== undefined) role.special = structuredClone(r.special);
  return role;
};

/** Every official character, in roles.json order. */
export const officialRoles: readonly RoleDefinition[] = deepFreeze(
  rolesJSON.map(toRole),
);

const rolesById: Record<RoleId, RoleDefinition> = Object.fromEntries(
  officialRoles.map((role) => [role.id, role]),
);

/** An official character by (clean) id. */
export const officialRole = (id: RoleId): RoleDefinition | undefined =>
  Object.hasOwn(rolesById, id) ? rolesById[id] : undefined;

export const isOfficialRole = (id: RoleId): boolean =>
  officialRole(id) !== undefined;

/** The official editions, in editions.json order. */
export const editions: readonly EditionMeta[] = deepFreeze(
  structuredClone(editionsJSON) as EditionMeta[],
);

/** An official edition by id. */
export const edition = (id: string): EditionMeta | undefined =>
  editions.find((e) => e.id === id);

const jinxesById: Record<RoleId, readonly Jinx[]> = deepFreeze(
  Object.fromEntries(
    jinxesJSON.map(({ id, jinx }) => [
      clean(id),
      jinx.map((j) => ({ id: clean(j.id), reason: j.reason })),
    ]),
  ),
);

/** The official jinxes a role lists (one direction only, as in jinxes.json). */
export const officialJinxes = (id: RoleId): readonly Jinx[] =>
  Object.hasOwn(jinxesById, id) ? jinxesById[id] : [];
