/**
 * The God of Ug's Ug hat (#359) and votes per seat, for the seat badge,
 * the seat and NPC token menus (npcMenu.ts) and the vote buttons. Pure:
 * they never change anything.
 */
import {
  GOD_OF_UG,
  seatVoteWeight,
  type GameView,
  type SeatId,
} from "../../engine/index.ts";
import { isStoryteller } from "./helpers.ts";

export { GOD_OF_UG };

/** Whether the God of Ug is in play, so there is an Ug hat. */
export const isGodOfUgInPlay = (view: GameView): boolean =>
  view.public.npcs.includes(GOD_OF_UG);

/** The seat wearing the Ug hat, public to everyone; null if nobody is. */
export const ugHatWearer = (view: GameView): SeatId | null =>
  view.public.ugHat ?? null;

/**
 * How many votes `seat` has (1 or 2): its own second vote or the Ug hat's
 * (engine `seatVoteWeight`). The vote buttons offer 2 only to such a seat.
 */
export const seatVotes = (view: GameView, seat: SeatId): 1 | 2 =>
  seatVoteWeight(view, seat);

/**
 * The seat token menu's Ug hat entry for `seat`: "give" (passing it here
 * from whoever wears it), "remove" on the wearer, or null when there is no
 * hat or the viewer isn't a storyteller.
 */
export function ugHatTokenItem(
  view: GameView,
  seat: SeatId,
): "give" | "remove" | null {
  if (!isStoryteller(view) || !isGodOfUgInPlay(view)) return null;
  return ugHatWearer(view) === seat ? "remove" : "give";
}
