/**
 * The keyboard shortcuts (#309): what each keymap action does, and which of
 * them a key runs now. The cog menu's rows (menuRows.ts) supply most actions
 * (a row's key works only when the row is shown and available); the rest
 * have no row. App.vue calls `runKey` for a key that got past the shared
 * guard (src/utils/shortcuts.ts).
 */
import type { ComputedRef } from "vue";
import {
  isStoryteller,
  myInvites,
  myLocation,
  sendOrToast,
  useGame,
} from "../../game";
import type { GameView } from "../../../engine/index.ts";
import { useKeymapStore } from "../../stores/keymap.ts";
import type { ActionId, Context } from "../../utils/keymap.ts";
import type { MenuTab } from "./menuRows.ts";

/** Something an action key runs, and whether it may run now. */
export interface Runnable {
  available: boolean;
  run: () => unknown;
}

/** The keymap contexts that hold for this viewer now. */
export function contextsNow(view: GameView): Set<Context> {
  const contexts = new Set<Context>();
  contexts.add(isStoryteller(view) ? "storyteller" : "player");
  contexts.add(view.public.nomination ? "nomination" : "no-nomination");
  if (myInvites(view).length > 0) contexts.add("invite-pending");
  return contexts;
}

/**
 * Runs the keymap's actions for `tabs` (the cog menu's rows, from
 * `useMenuRows`) and the actions without a row.
 */
export function useShortcuts(tabs: ComputedRef<MenuTab[]>) {
  const game = useGame();
  const { view } = game;
  const keymap = useKeymapStore();

  /** Actions with no menu row. */
  const extra = (): Partial<Record<ActionId, Runnable>> => ({
    /** Leave the private chat or public room for the town square. */
    "leave-chat": {
      available: myLocation(view.value) !== null,
      run: () => sendOrToast(game, { type: "leaveConversation" }),
    },
  });

  /** What action `id` does now, if this viewer has it. */
  function runnable(id: ActionId): Runnable | undefined {
    for (const tab of tabs.value) {
      const row = tab.rows.find((r) => r.action === id);
      if (row) {
        return { available: row.shown && row.available, run: row.run };
      }
    }
    return extra()[id];
  }

  /**
   * Run the action on `key` (a `KeyboardEvent.key`) for this viewer, if any
   * and it is available. Whether something ran.
   */
  function runKey(key: string): boolean {
    const action = keymap.resolveAction(key, contextsNow(view.value));
    if (!action) return false;
    const target = runnable(action.id);
    if (!target?.available) return false;
    target.run();
    return true;
  }

  return { runKey, runnable };
}
