/**
 * The keyboard shortcuts (#309): what each keymap action does, and which of
 * them a key runs now. The cog menu's rows (menuRows.ts) supply most actions
 * (a row's key works only when the row is shown and available); the rest
 * have no row. App.vue calls `runKey` for a key that got past the shared
 * guard (src/utils/shortcuts.ts).
 */
import type { ComputedRef } from "vue";
import {
  chatRequests,
  isNomineeTraveller,
  isStoryteller,
  myInvites,
  myLocation,
  sendOrToast,
  useGame,
} from "../../game";
import { useVoice } from "../../game/voice/index.ts";
import { useUiStore } from "../../stores/ui.ts";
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
  const ui = useUiStore();
  const voice = useVoice();
  const send = (command: Parameters<typeof sendOrToast>[1]) =>
    sendOrToast(game, command);

  /** Accept the viewer's `n`th pending chat request (1 = the oldest). */
  const acceptInvite = (n: number): Runnable => {
    const request = chatRequests(view.value)[n - 1];
    return {
      available: !!request,
      run: () =>
        request &&
        send({
          type: "respondToInvite",
          invite: request.invite.id,
          accept: true,
        }),
    };
  };

  /**
   * [Space] during a nomination: a storyteller marks the nominee for
   * execution (as the vote's Mark); a player's raised hand is their vote
   * (#291), so theirs is Raise Hand's row, locked-vote notice and all.
   */
  const vote = (): Runnable => {
    const v = view.value;
    const nomination = v.public.nomination;
    if (!nomination) return { available: false, run: () => undefined };
    if (isStoryteller(v)) {
      return {
        available:
          !isNomineeTraveller(v) && v.public.markedSeat !== nomination.nominee,
        run: () => send({ type: "markSeat", seat: nomination.nominee }),
      };
    }
    return rowRunnable("raise-hand") ?? { available: false, run: () => {} };
  };

  /** Actions with no menu row. */
  const extra = (): Partial<Record<ActionId, Runnable>> => {
    const state = voice.state.value;
    const on = voice.available.value;
    return {
      /** Leave the private chat or public room for the town square. */
      "leave-chat": {
        available: myLocation(view.value) !== null,
        run: () => send({ type: "leaveConversation" }),
      },
      "accept-invite-1": acceptInvite(1),
      "accept-invite-2": acceptInvite(2),
      "accept-invite-3": acceptInvite(3),
      vote: vote(),
      // the voice toggles at the top right (VoiceToggles.vue), as they
      // allow them: spectators can't speak or show a camera
      deafen: {
        available: on,
        run: () => voice.setDeafened(!state.deafened),
      },
      // a toggle with an open mic; in push to talk the key is held to talk
      // instead (src/game/voice/pushToTalk.ts), so its keyup does nothing
      mute: {
        available:
          on &&
          state.canPublish &&
          !voice.pushToTalk.value &&
          (state.status === "on" || state.status === "reconnecting"),
        run: () => voice.setMuted(!state.muted),
      },
      camera: {
        available: on && state.canPublish,
        run: () => voice.setCamera(!state.cameraWanted),
      },
      shortcuts: { available: true, run: () => ui.openSettings("shortcuts") },
    };
  };

  /** What the cog menu's row for action `id` does now, if it has one. */
  function rowRunnable(id: ActionId): Runnable | undefined {
    for (const tab of tabs.value) {
      const row = tab.rows.find((r) => r.action === id);
      if (row) {
        return { available: row.shown && row.available, run: row.run };
      }
    }
    return undefined;
  }

  /** What action `id` does now, if this viewer has it. */
  function runnable(id: ActionId): Runnable | undefined {
    return rowRunnable(id) ?? extra()[id];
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
