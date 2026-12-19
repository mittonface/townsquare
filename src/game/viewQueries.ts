/**
 * The engine's read-only queries (night order, vote maths), run on a
 * GameView instead of the full GameState.
 *
 * Those queries take a GameState but read only `public`, `grimoire` and
 * `ballots`, which a view carries whole (see engine/view.ts). The adapter
 * builds a state-shaped object from those partitions; everything else is
 * deliberately missing, so a query that starts reading more fails loudly in
 * tests/unit/game/viewQueries.test.ts rather than silently returning wrong
 * results. If the engine's signatures are narrowed to
 * `Pick<GameState, "public" | "grimoire" | "ballots">`, the cast goes away.
 */
import {
  nightNumbers,
  nightOrder,
  type NightOrder,
} from "../../engine/nightOrder.ts";
import {
  canStillVote,
  countedSeats,
  isExile,
  majority,
  voteCount,
} from "../../engine/votes.ts";
import type {
  GameState,
  GameView,
  RoleId,
  SeatId,
} from "../../engine/index.ts";
import { memoByView } from "./memo.ts";

function asState(view: GameView): GameState {
  return {
    public: view.public,
    ballots: view.ballots,
    grimoire: view.grimoire,
  } as unknown as GameState;
}

/**
 * The night sheet. A viewer who can see the grimoire (storytellers, or
 * everyone once it is revealed) gets the full sheet with seats. Anyone else
 * gets the script's sheet as if no characters were assigned: no seats, no
 * Travellers and no off-script characters (the old player night sheet).
 */
export function viewNightOrder(view: GameView): NightOrder {
  if (view.grimoire) return nightOrder(asState(view));
  const noGrimoire: GameView["grimoire"] = {
    roles: {},
    reminders: {},
    bluffs: [null, null, null],
    nightProgress: {},
    voteHistory: [],
    revealed: false,
    characterRules: {},
    secretGhostVotes: [],
  };
  return nightOrder(asState({ ...view, grimoire: noGrimoire }));
}

/**
 * Each character's night order badge numbers (see engine nightNumbers).
 * Empty without the grimoire: badges are for storytellers. Answered once
 * per view, as every seat asks (#168); don't change the answer.
 */
export const viewNightNumbers = memoByView(
  (view: GameView): Record<RoleId, { first: number; other: number }> =>
    view.grimoire ? nightNumbers(viewNightOrder(view)) : {},
);

export interface VoteTally {
  /** Votes counted so far (a two-vote seat counts 2). */
  count: number;
  /** Votes needed: half the living (everyone, for an exile), rounded up. */
  majority: number;
  isExile: boolean;
  /** Seats whose votes count so far, in voting order. */
  counted: string[];
}

/**
 * The tally of the open nomination as this viewer can see it, or null
 * without one. With `secretVote` on, a player sees only their own ballot,
 * so their count is a lower bound; storytellers always see the real count.
 */
export function viewVoteTally(view: GameView): VoteTally | null {
  const nomination = view.public.nomination;
  if (!nomination) return null;
  const state = asState(view);
  const exile = isExile(state, nomination.nominee);
  return {
    count: voteCount(state),
    majority: majority(state, exile),
    isExile: exile,
    counted: countedSeats(state),
  };
}

/** Whether `seat`'s vote in the open nomination isn't locked in yet. */
export function viewCanStillVote(view: GameView, seat: SeatId): boolean {
  const { nomination, seats } = view.public;
  if (!nomination) return false;
  return canStillVote(
    seats.indexOf(seat),
    seats.indexOf(nomination.nominee),
    nomination.lockedUpTo,
    seats.length,
  );
}
