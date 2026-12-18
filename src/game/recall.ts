/**
 * Recall to Town Square (#244): a storyteller asks everyone away from the
 * square to come back. Each of them gets a `notify` (the sound plays, as for
 * any notify) and this message. Nobody is moved: going back is their own
 * choice, so the message offers to take them there.
 */
import type { GameView } from "../../engine/index.ts";
import type { NotifyEffect } from "../../engine/protocol.ts";
import { dialog as appDialog } from "../utils/dialog.js";
import { myLocation } from "./conversations.ts";
import type { GameClient } from "./client.ts";

export const RECALL_MESSAGE =
  "The storyteller asks everyone to come back to the town square. Go back now?";

interface Confirm {
  confirm(message: string): Promise<boolean>;
}

/**
 * The `onNotify` handler for the live game's client: a recall asks (once at
 * a time) whether to go back, and goes if the answer is yes and the viewer
 * is still away.
 */
export function recallNotice(
  game: Pick<GameClient, "view" | "send">,
  dialog: Confirm = appDialog,
): (effect: NotifyEffect) => void {
  let asking = false;
  return (effect) => {
    if (effect.reason !== "recall" || asking) return;
    asking = true;
    void dialog
      .confirm(RECALL_MESSAGE)
      .then((yes) => {
        if (yes && myLocation(game.view.value) !== null) {
          return game.send({ type: "leaveConversation" });
        }
      })
      .finally(() => {
        asking = false;
      });
  };
}

/**
 * Whether anyone but the viewer is away from the town square, as far as the
 * viewer can see: for the storyteller's Recall row (storytellers see every
 * place, listening spectators included). Mirrors the engine's rule.
 */
export function someoneAway(view: GameView): boolean {
  const me = view.me?.id;
  const others = (ids: string[]) => ids.some((id) => id !== me);
  return (
    others(Object.keys(view.roomOccupants)) ||
    others(Object.keys(view.spectatorLocations)) ||
    Object.values(view.conversations.byId).some((c) => others(c.members))
  );
}
