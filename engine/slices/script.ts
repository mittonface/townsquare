import { reject, storyteller, type Slice } from "../core.ts";
import { editionScript, isNpc, isTraveller, parseScript } from "../scripts.ts";
import type { ScriptRoleInput } from "../scripts.ts";
import type { GameState, RoleId } from "../types.ts";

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
    allowed: storyteller,
    apply({ draft, command: { roleId } }) {
      if (!draft.public.npcs.includes(roleId)) reject("not in play");
      draft.public.npcs = draft.public.npcs.filter((id) => id !== roleId);
    },
  },
};
