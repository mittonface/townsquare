/**
 * The NPC token menu (#358): what a click on a Fabled or Loric token in
 * play offers the viewer. Reusable: an NPC with an action of its own adds an
 * item here and in NpcTokenMenu.vue. Pure.
 */
import type { GameView, PickKind, RoleId } from "../../engine/index.ts";
import { isStoryteller } from "./helpers.ts";
import { GOD_OF_UG, ugHatWearer } from "./npcs.ts";
import { canStartPickVote, PICK_ROLE } from "./picks.ts";

export interface NpcMenuItems {
  /** Start the pick vote this NPC runs (the Fiddler's), or null. */
  pick: PickKind | null;
  /** The Ferryman: restore every dead player's vote token (#357), storytellers. */
  restoreVotes: boolean;
  /**
   * The God of Ug's Ug hat (#359): "give" it to a seat, or "pass" it on
   * from its wearer (the storyteller then clicks a seat), or null.
   */
  ugHat: "give" | "pass" | null;
  /** Take the Ug hat off its wearer (#359). */
  removeUgHat: boolean;
  /** Remove it from play: storytellers. */
  remove: boolean;
}

export function npcMenuItems(view: GameView, roleId: RoleId): NpcMenuItems {
  return {
    pick:
      roleId === PICK_ROLE.fiddler && canStartPickVote(view) ? "fiddler" : null,
    restoreVotes: roleId === "ferryman" && isStoryteller(view),
    ugHat: ugHatItem(view, roleId),
    removeUgHat: ugHatItem(view, roleId) !== null && ugHatWearer(view) !== null,
    remove: isStoryteller(view),
  };
}

function ugHatItem(view: GameView, roleId: RoleId): "give" | "pass" | null {
  if (roleId !== GOD_OF_UG || !isStoryteller(view)) return null;
  return ugHatWearer(view) === null ? "give" : "pass";
}

/** Does a click on this NPC's token open a menu at all? */
export function hasNpcMenu(view: GameView, roleId: RoleId): boolean {
  const items = npcMenuItems(view, roleId);
  return Object.values(items).some(Boolean);
}

/** Has this NPC's once-per-game pick vote run this game (shown as "used")? */
export function npcUsed(view: GameView, roleId: RoleId): boolean {
  return (
    roleId === PICK_ROLE.fiddler && view.public.picksRun.includes("fiddler")
  );
}
