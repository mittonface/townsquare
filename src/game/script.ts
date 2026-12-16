/**
 * Helpers for the script and reference modals: Fabled/Loric you can add,
 * jinxes on the script, splitting a script file for `loadScript`, and a
 * shuffle that takes its randomness as an argument (the engine has none).
 */
import { officialJinxes, officialRoles } from "../../engine/reference/index.ts";
import type { ScriptRoleInput } from "../../engine/scripts.ts";
import type { GameView, RoleDefinition, RoleId } from "../../engine/index.ts";
import { roleById, scriptRoles } from "./helpers.ts";

/**
 * The Fabled or Loric (all of them, or one `type`) that aren't in play yet:
 * the official ones plus the custom script's own. Replaces `state.otherNpcs`.
 */
export function availableNpcs(
  view: GameView,
  type?: "fabled" | "loric",
): RoleDefinition[] {
  const inPlay = new Set(view.public.npcs);
  const wanted = (r: RoleDefinition) =>
    type ? r.team === type : r.team === "fabled" || r.team === "loric";
  const ids = new Set<RoleId>();
  return [...officialRoles, ...view.public.script.customRoles].filter((r) => {
    if (!wanted(r) || inPlay.has(r.id) || ids.has(r.id)) return false;
    ids.add(r.id);
    return true;
  });
}

export interface ScriptJinx {
  first: RoleDefinition;
  second: RoleDefinition;
  reason: string;
}

/** The jinxes between two characters that are both on the script. */
export function scriptJinxes(view: GameView): ScriptJinx[] {
  const roles = scriptRoles(view);
  const seen = new Set<string>();
  const jinxes: ScriptJinx[] = [];
  for (const first of roles) {
    for (const jinx of [...officialJinxes(first.id), ...(first.jinxes ?? [])]) {
      const second = roleById(view, jinx.id);
      const onScript = roles.some((r) => r.id === jinx.id);
      const key = `${first.id}/${jinx.id}`;
      if (!second || !onScript || seen.has(key)) continue;
      seen.add(key);
      jinxes.push({ first, second, reason: jinx.reason });
    }
  }
  return jinxes;
}

/**
 * Split a parsed script file into the `loadScript` payload: the `_meta`
 * entry apart from the characters. Everything else (cleaning ids, dropping
 * invalid characters, defaults) is the engine's. Returns undefined when the
 * file isn't a list.
 */
export function splitScript(
  raw: unknown,
): { roles: ScriptRoleInput[]; meta: Record<string, unknown> } | undefined {
  if (!Array.isArray(raw)) return undefined;
  let meta: Record<string, unknown> = {};
  const roles: ScriptRoleInput[] = [];
  for (const entry of raw) {
    if (
      entry &&
      typeof entry === "object" &&
      !Array.isArray(entry) &&
      (entry as { id?: unknown }).id === "_meta"
    ) {
      meta = entry as Record<string, unknown>;
    } else {
      roles.push(entry);
    }
  }
  return { roles, meta };
}

/** A shuffled copy (Fisher-Yates). `random` returns [0, 1), like Math.random. */
export function shuffled<T>(items: readonly T[], random = Math.random): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}
