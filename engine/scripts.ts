/**
 * Scripts: official editions, custom script parsing, and looking characters
 * up in the script in play. Pure functions over plain data.
 */
import {
  clean,
  edition,
  isTeam,
  officialJinxes,
  officialRole,
  officialRoles,
} from "./reference/index.ts";
import type {
  EditionMeta,
  Jinx,
  RoleDefinition,
  RoleId,
  Script,
  ScriptMeta,
  Team,
} from "./types.ts";

/** A custom script entry as written by the script tool (untrusted input). */
export type ScriptRoleInput =
  | string
  | ({ id: string } & Partial<Record<string, unknown>>);

const isNpcTeam = (team: Team) => team === "fabled" || team === "loric";

/** Travellers first, then townsfolk, outsiders, minions, demons (as today). */
const byTeam = (a: RoleDefinition, b: RoleDefinition) =>
  b.team.localeCompare(a.team);

/**
 * A character by id, as the script in play defines it: official ids always
 * resolve to the official character; anything else to the script's custom
 * definition.
 */
export const roleOf = (
  script: Script,
  id: RoleId,
): RoleDefinition | undefined =>
  officialRole(id) ?? script.customRoles.find((role) => role.id === id);

/** True if `id` is a Traveller (official, or defined by the script). */
export const isTraveller = (script: Script, id: RoleId | null): boolean =>
  id !== null && roleOf(script, id)?.team === "traveller";

/** True if `id` is a Fabled or Loric the storyteller can put in play. */
export const isNpc = (script: Script, id: RoleId): boolean => {
  const role = roleOf(script, id);
  return role !== undefined && isNpcTeam(role.team);
};

/** Official Travellers that aren't on the script. */
export const otherTravellers = (script: Script): RoleDefinition[] =>
  officialRoles.filter(
    (r) => r.team === "traveller" && !script.roles.includes(r.id),
  );

/** The script for an official edition, or undefined for an unknown id. */
export function editionScript(editionId: string): Script | undefined {
  const meta = edition(editionId);
  if (!meta) return undefined;
  const roles = (meta.roles ?? [])
    .map((id) => officialRole(id)!)
    .sort(byTeam)
    .map((role) => role.id);
  return { edition: structuredClone(meta), roles, customRoles: [] };
}

// ------------------------------------------------------------ custom scripts

const GENERIC_ICONS: Partial<Record<Team, string>> = {
  townsfolk: "townsfolk",
  outsider: "outsider",
  minion: "minion",
  demon: "demon",
  fabled: "fabled",
  loric: "loric",
};

const isString = (v: unknown): v is string => typeof v === "string";
const strings = (v: unknown): string[] | undefined =>
  Array.isArray(v) ? v.filter(isString) : undefined;
const nightNumber = (v: unknown): number =>
  typeof v === "number" && Number.isFinite(v) ? Math.abs(v) : 0;

/** A custom role with defaults filled in, or undefined if it's invalid. */
function customRole(
  input: Record<string, unknown>,
  id: RoleId,
): RoleDefinition | undefined {
  const team = input.team === "traveler" ? "traveller" : input.team;
  const { name, ability } = input;
  if (!isString(name) || !name || !isString(ability) || !ability) return;
  if (!isTeam(team)) return;
  const role: RoleDefinition = {
    id,
    name,
    team,
    edition: "custom",
    ability,
    firstNight: nightNumber(input.firstNight),
    firstNightReminder: isString(input.firstNightReminder)
      ? input.firstNightReminder
      : "",
    otherNight: nightNumber(input.otherNight),
    otherNightReminder: isString(input.otherNightReminder)
      ? input.otherNightReminder
      : "",
    reminders: strings(input.reminders) ?? [],
    remindersGlobal: strings(input.remindersGlobal) ?? [],
    setup: input.setup === true,
    isCustom: true,
    image: isString(input.image) ? input.image : strings(input.image) ?? "",
    imageAlt: GENERIC_ICONS[team] ?? "traveller",
  };
  if (isString(input.flavor)) role.flavor = input.flavor;
  if (Array.isArray(input.special)) {
    role.special = structuredClone(
      input.special.filter((s) => s && typeof s === "object"),
    );
  }
  if (Array.isArray(input.jinxes)) {
    const jinxes: Jinx[] = input.jinxes
      .filter((j) => j && isString(j.id) && isString(j.reason))
      .map((j) => ({ id: clean(j.id), reason: j.reason }));
    if (jinxes.length) role.jinxes = jinxes;
  }
  return role;
}

/** The `_meta` of a custom script, keeping only known, well-typed fields. */
export function cleanMeta(input: Record<string, unknown>): ScriptMeta {
  const meta: ScriptMeta = {};
  for (const key of [
    "name",
    "author",
    "logo",
    "background",
    "almanac",
  ] as const) {
    if (isString(input[key])) meta[key] = input[key];
  }
  if (typeof input.hideTitle === "boolean") meta.hideTitle = input.hideTitle;
  for (const key of ["firstNight", "otherNight"] as const) {
    const list = strings(input[key]);
    if (list) meta[key] = list.map(clean);
  }
  const bootlegger = strings(input.bootlegger);
  if (bootlegger) meta.bootlegger = bootlegger;
  return meta;
}

export interface ParsedScript {
  script: Script;
  npcs: RoleId[]; // Fabled/Loric to put in play: the script's, plus djinn/bootlegger
}

/**
 * Parse a custom script (the script tool's JSON, `_meta` split off into
 * `meta`). Ports `setCustomRoles` + `setEdition` from the old store:
 * bare string ids, `traveler` -> `traveller`, official ids resolve to the
 * official character, invalid entries are dropped, custom roles get defaults
 * and a generic icon, Fabled/Loric go in play, and the Djinn and Bootlegger
 * are added when needed. Returns undefined if nothing valid is left.
 */
export function parseScript(
  input: unknown[],
  metaInput: Record<string, unknown>,
): ParsedScript | undefined {
  const roles: RoleDefinition[] = [];
  for (const entry of input) {
    const raw: Record<string, unknown> | undefined = isString(entry)
      ? { id: entry }
      : entry && typeof entry === "object" && !Array.isArray(entry)
        ? (entry as Record<string, unknown>)
        : undefined;
    if (!raw || !isString(raw.id)) continue;
    const id = clean(raw.id);
    if (!id || id === "meta") continue; // "_meta" left in the list
    const role = officialRole(id) ?? customRole(raw, id);
    if (!role) continue;
    // a later definition of the same id wins
    const existing = roles.findIndex((r) => r.id === id);
    if (existing >= 0) roles.splice(existing, 1);
    roles.push(role);
  }
  if (!roles.length) return undefined;
  roles.sort(byTeam);

  const meta = cleanMeta(metaInput);
  const editionMeta: EditionMeta = { ...meta, id: "custom" };
  const script: Script = {
    edition: editionMeta,
    roles: roles.filter((r) => !isNpcTeam(r.team)).map((r) => r.id),
    customRoles: roles.filter((r) => r.isCustom),
  };

  const npcs = roles.filter((r) => isNpcTeam(r.team)).map((r) => r.id);
  const onScript = new Set(roles.map((r) => r.id));
  const jinxed = roles.some((role) =>
    [...officialJinxes(role.id), ...(role.jinxes ?? [])].some((j) =>
      onScript.has(j.id),
    ),
  );
  if (jinxed && !npcs.includes("djinn")) npcs.push("djinn");
  const bootlegger =
    roles.some((r) => r.isCustom) || (meta.bootlegger?.length ?? 0) > 0;
  if (bootlegger && !npcs.includes("bootlegger")) npcs.push("bootlegger");
  return { script, npcs };
}
