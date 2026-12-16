/**
 * Pure questions about the open nomination, for Vote.vue and the menu.
 * They read a GameView and never change anything.
 */
import type { GameView, SeatId } from "../../engine/index.ts";
import { MAX_SPEED_MS, MIN_SPEED_MS } from "../../engine/slices/voting.ts";
import type { GameClient, SendResult } from "./client.ts";
import { mySeat, seatRole } from "./helpers.ts";
import { LocalGameClient } from "./localClient.ts";
import { viewCanStillVote } from "./viewQueries.ts";

export { MAX_SPEED_MS, MIN_SPEED_MS };

/** The step the speed buttons change the time per player by. */
export const SPEED_STEP_MS = 100;

/** Whether a seat's occupant is present: seated and connected. */
export function isSeatPresent(view: GameView, seat: SeatId): boolean {
  const occupant = view.public.seatsById[seat]?.occupant;
  if (!occupant) return false;
  return view.members.some((m) => m.id === occupant && m.connected);
}

/** True when the nominee is a Traveller (an exile): the vote needs half of everyone. */
export function isNomineeTraveller(view: GameView): boolean {
  const nominee = view.public.nomination?.nominee;
  return !!nominee && seatRole(view, nominee)?.role.team === "traveller";
}

/** The viewer's own ballot for the open nomination: 0 (none), 1 or 2. */
export function myVote(view: GameView): 0 | 1 | 2 {
  const seat = mySeat(view);
  return (seat && view.ballots.votes[seat]) || 0;
}

/**
 * Whether the viewer may still cast a vote: seated and present, not a dead
 * seat that spent its ghost vote (unless the nominee is a Traveller), and
 * their seat's turn isn't locked yet.
 * GAP: ghost vote rule is UI-only until `vote` rejects it for players.
 */
export function canIVote(view: GameView): boolean {
  const seat = mySeat(view);
  if (!seat || !view.public.nomination) return false;
  if (!isSeatPresent(view, seat)) return false;
  if (view.public.seatsById[seat].ghostVoteUsed && !isNomineeTraveller(view)) {
    return false;
  }
  return viewCanStillVote(view, seat);
}

/**
 * Whether the vote count may be shown to this viewer: always to the
 * storyteller; to players unless the vote is secret, or while nothing has
 * started yet.
 */
export function canSeeTally(view: GameView, isStoryteller: boolean): boolean {
  const nomination = view.public.nomination;
  if (!nomination) return false;
  return (
    isStoryteller ||
    !view.public.settings.secretVote ||
    (!nomination.inProgress && nomination.lockedUpTo < 1)
  );
}

/** The new time per player after pressing a speed button, or null when out of range. */
export function steppedSpeed(current: number, diff: number): number | null {
  const next = Math.round(current + diff);
  return next >= MIN_SPEED_MS && next <= MAX_SPEED_MS ? next : null;
}

/** CSS rotations (degrees) of the nominator and nominee clock hands. */
export function voteArrows(view: GameView): {
  nominator: number;
  nominee: number;
} {
  const nomination = view.public.nomination;
  const { seats } = view.public;
  if (!nomination || !seats.length) return { nominator: 0, nominee: 0 };
  const nominator = seats.indexOf(nomination.nominator);
  const nominee = seats.indexOf(nomination.nominee);
  const lock = Math.min(nomination.lockedUpTo, seats.length);
  return {
    nominator: Math.round((nominator / seats.length) * 360),
    nominee: Math.round((360 * (nominee + lock)) / seats.length),
  };
}

/** Whether any seat has nobody connected in it (the storyteller is warned before a vote). */
export function isAnySeatEmpty(view: GameView): boolean {
  return view.public.seats.some((seat) => !isSeatPresent(view, seat));
}

/**
 * Forget the recorded nominations.
 * GAP: clearVoteHistory. The engine has no such command, so this is local
 * only: it rewrites the local game's state. A live game reports an error.
 */
export function clearVoteHistory(client: GameClient): SendResult {
  if (!(client instanceof LocalGameClient)) {
    return {
      ok: false,
      error: "vote history can't be cleared in a live game yet",
    };
  }
  const state = client.state;
  state.grimoire.voteHistory = [];
  return client.replaceState(state);
}
