/**
 * The Banshee (#351), for the seat token menu, the seat badge and the
 * notices. Pure: they never change anything. The storyteller recognises
 * the Banshee from the grimoire; everyone else only learns of one once the
 * storyteller says the Demon killed it (`public.bansheeKilled`).
 */
import {
  BANSHEE,
  ghostVoteExempt,
  isBansheeKilled,
  type GameView,
  type SeatId,
} from "../../engine/index.ts";
import { isStoryteller } from "./helpers.ts";

export { BANSHEE, ghostVoteExempt, isBansheeKilled };

/** What everyone is told when the storyteller announces it. */
export const BANSHEE_NOTICE = "The Banshee has been killed by the Demon";

/**
 * The seat token menu's Banshee entry for `seat`: "kill" on a seat whose
 * character is the Banshee, "undo" on one already killed by the Demon, or
 * null (also for anyone but a storyteller).
 */
export function bansheeTokenItem(
  view: GameView,
  seat: SeatId,
): "kill" | "undo" | null {
  if (!isStoryteller(view)) return null;
  if (isBansheeKilled(view, seat)) return "undo";
  return view.grimoire?.roles[seat]?.roleId === BANSHEE ? "kill" : null;
}
