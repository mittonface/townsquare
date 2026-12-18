/**
 * Pure questions about the open nomination, for Vote.vue and the menu.
 * They read a GameView and never change anything.
 */
import type { GameView, SeatId } from "../../engine/index.ts";
import { MAX_SPEED_MS, MIN_SPEED_MS } from "../../engine/slices/voting.ts";
import {
  blockOutcome,
  blockStatus,
  isExile,
  voteCount,
  type BlockOutcome,
} from "../../engine/votes.ts";
import { isStoryteller, mySeat, seatName, seatRole } from "./helpers.ts";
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
 * (The engine's `vote` enforces the same rule; this decides what to show.)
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

/** The vote panel's lines about the block (#297); see `viewBlock`. */
export interface BlockLines {
  /** Who is on the block today: "On the block: Bob (5)". */
  status: string;
  /** What this nominee needs: "5 to tie · 6 to put Carol on the block". */
  needs: string;
  /** Once every seat is locked: what this vote does to the block. */
  outcome: string | null;
}

/**
 * Today's block and what the open nomination needs, for the vote panel.
 * Storytellers only, as it comes from the vote history, which only they
 * see (engine `blockStatus`); null for anyone else or without a nomination.
 */
export function viewBlock(view: GameView): BlockLines | null {
  const nomination = view.public.nomination;
  if (!nomination || !isStoryteller(view) || !view.grimoire) return null;
  const status = blockStatus(view);
  const { onBlock, highest, tied, toTie, toBlock } = status;
  const nominee = seatName(view, nomination.nominee);
  const exile = isExile(view, nomination.nominee);
  const finished = nomination.lockedUpTo > view.public.seats.length;
  const count = voteCount(view);
  const outcomes: Record<BlockOutcome, string> = {
    block: `${nominee} goes on the block (${count})`,
    tie: `Tied at ${count}: nobody on the block`,
    none: onBlock
      ? `Not enough: ${onBlock.name} stays on the block`
      : "Not enough to go on the block",
    exile: "An exile doesn't change the block",
  };
  return {
    status: onBlock
      ? `On the block: ${onBlock.name} (${onBlock.votes})`
      : tied
        ? `Tied at ${highest}: nobody on the block`
        : "Nobody on the block",
    needs: exile
      ? "Exile votes don't count toward the block"
      : toTie === null
        ? `${toBlock} to go on the block`
        : `${toTie} to tie · ${toBlock} to put ${nominee} on the block`,
    outcome: finished
      ? `Result: ${outcomes[blockOutcome(status, count, exile)]}`
      : null,
  };
}
