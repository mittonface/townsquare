import { command, reject, storyteller, validId, type Slice } from "../core.ts";
import { editionScript, isNpc, isTraveller, parseScript } from "../scripts.ts";
import type { ScriptRoleInput } from "../scripts.ts";
import type { GameState, RoleId } from "../types.ts";
import {
  array,
  custom,
  invalid,
  json,
  record,
  refine,
  string,
  valid,
  type Validator,
} from "../validate.ts";

/** Characters in a custom script (official scripts have about 25). */
export const MAX_SCRIPT_ROLES = 250;
/** A custom script's roles and meta, as JSON. Every official character, as full objects, is about 90 kB. */
export const MAX_SCRIPT_BYTES = 512 * 1024;
/** A script entry's id before clean() (custom scripts may use names as ids). */
const MAX_SCRIPT_ID = 100;

const scriptId = string({ min: 1, max: MAX_SCRIPT_ID });
const scriptJson = json({ maxDepth: 6 });

const isEntry = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v === "object" && !Array.isArray(v);

/**
 * A script's entries: bare ids, or objects with an id and any other JSON
 * fields (parseScript keeps the fields it knows). Like parseScript, entries
 * of any other shape are dropped rather than refused, as the script tool
 * and hand-edited scripts produce them; sizes are always enforced.
 */
export const scriptRoles: Validator<ScriptRoleInput[]> = custom((input) => {
  const entries = array(scriptJson, { max: MAX_SCRIPT_ROLES })(input);
  if (!entries.ok) return entries;
  const roles: ScriptRoleInput[] = [];
  for (const [i, entry] of entries.value.entries()) {
    const raw = isEntry(entry) ? entry.id : entry;
    if (typeof raw !== "string") continue;
    const id = scriptId(raw);
    if (!id.ok) return invalid(`[${i}]: id ${id.reason}`);
    roles.push(isEntry(entry) ? { ...entry, id: raw } : raw);
  }
  return valid(roles);
});

/** A custom script's `_meta` entry. */
export const scriptMeta = record(string({ max: MAX_SCRIPT_ID }), scriptJson, {
  maxKeys: 50,
});

/** The size limit on a custom script (for `refine`). */
export const scriptSize = (script: {
  roles: ScriptRoleInput[];
  meta: Record<string, unknown>;
}) =>
  JSON.stringify([script.roles, script.meta]).length > MAX_SCRIPT_BYTES
    ? `the script must be at most ${MAX_SCRIPT_BYTES} characters as JSON`
    : undefined;

const loadScript = refine(
  command("loadScript", { roles: scriptRoles, meta: scriptMeta }),
  scriptSize,
);

/**
 * The script in play (an official edition or a custom script), and the
 * Fabled/Loric in play. Reference data is in engine/reference/, script
 * parsing and role lookup in engine/scripts.ts, night order in
 * engine/nightOrder.ts.
 */
export type ScriptCommand =
  | { type: "setEdition"; editionId: string }
  | {
      type: "loadScript";
      roles: ScriptRoleInput[]; // the script without its `_meta` entry
      meta: Record<string, unknown>; // the `_meta` entry, or {}
    }
  | { type: "addNpc"; roleId: RoleId }
  | { type: "removeNpc"; roleId: RoleId };

/** A new script starts a new game: night numbering restarts (as today). */
function afterScriptChange(draft: GameState) {
  draft.public.phase.number = 0;
  // a seat's Traveller is public only while the script says it's a Traveller
  for (const id of draft.public.seats) {
    const roleId = draft.grimoire.roles[id]?.roleId ?? null;
    draft.public.seatsById[id].travellerRole = isTraveller(
      draft.public.script,
      roleId,
    )
      ? roleId
      : null;
  }
}

export const scriptSlice: Slice<ScriptCommand> = {
  setEdition: {
    validate: command("setEdition", { editionId: validId }),
    allowed: storyteller,
    apply({ draft, command: { editionId } }) {
      const script =
        typeof editionId === "string" ? editionScript(editionId) : undefined;
      if (!script) return reject(`unknown edition ${editionId}`);
      draft.public.script = script;
      draft.public.npcs = [];
      afterScriptChange(draft);
    },
  },

  loadScript: {
    validate: loadScript,
    allowed: storyteller,
    apply({ draft, command: { roles, meta } }) {
      if (!Array.isArray(roles)) reject("roles must be a list");
      if (!meta || typeof meta !== "object" || Array.isArray(meta)) {
        reject("meta must be an object");
      }
      const parsed = parseScript(roles, meta);
      if (!parsed) return reject("the script has no valid characters");
      draft.public.script = parsed.script;
      draft.public.npcs = parsed.npcs;
      afterScriptChange(draft);
    },
  },

  addNpc: {
    validate: command("addNpc", { roleId: validId }),
    allowed: storyteller,
    apply({ draft, command: { roleId } }) {
      if (typeof roleId !== "string" || !isNpc(draft.public.script, roleId)) {
        reject(`${roleId} is not a Fabled or Loric`);
      }
      if (draft.public.npcs.includes(roleId)) reject("already in play");
      draft.public.npcs.push(roleId);
    },
  },

  removeNpc: {
    validate: command("removeNpc", { roleId: validId }),
    allowed: storyteller,
    apply({ draft, command: { roleId } }) {
      if (!draft.public.npcs.includes(roleId)) reject("not in play");
      draft.public.npcs = draft.public.npcs.filter((id) => id !== roleId);
    },
  },
};
