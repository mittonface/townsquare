/**
 * The NPC token menu (#358): what a click on a Fabled or Loric token in
 * play offers the viewer. Reusable: an NPC with an action of its own adds an
 * item here and in NpcTokenMenu.vue. Pure.
 */
import type { GameView, PickKind, RoleId } from "../../engine/index.ts";
import { isStoryteller } from "./helpers.ts";
import { canStartPickVote, PICK_ROLE } from "./picks.ts";

export interface NpcMenuItems {
  /** Start the pick vote this NPC runs (the Fiddler's), or null. */
  pick: PickKind | null;
  /** The Ferryman: restore every dead player's vote token (#357), storytellers. */
  restoreVotes: boolean;
  /** Remove it from play: storytellers. */
  remove: boolean;
}

export function npcMenuItems(view: GameView, roleId: RoleId): NpcMenuItems {
  return {
    pick:
      roleId === PICK_ROLE.fiddler && canStartPickVote(view) ? "fiddler" : null,
    restoreVotes: roleId === "ferryman" && isStoryteller(view),
    remove: isStoryteller(view),
  };
}

/** Does a click on this NPC's token open a menu at all? */
export function hasNpcMenu(view: GameView, roleId: RoleId): boolean {
  const items = npcMenuItems(view, roleId);
  return items.pick !== null || items.restoreVotes || items.remove;
}

/** Has this NPC's once-per-game pick vote run this game (shown as "used")? */
export function npcUsed(view: GameView, roleId: RoleId): boolean {
  return (
    roleId === PICK_ROLE.fiddler && view.public.picksRun.includes("fiddler")
  );
}
