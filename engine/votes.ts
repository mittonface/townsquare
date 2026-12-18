/**
 * Vote maths: voting order, counting and who can still vote. Voting starts
 * with the seat after the nominee and ends with the nominee. `lockedUpTo`
 * counts locked seats in that order: 0 means nothing is locked (every vote
 * counts), 1 means voting has just begun, and `seatCount + 1` means every
 * seat is locked and the vote is finished.
 */
import type { GameData, SeatId, VoteRecord } from "./types.ts";

/** Position of `seatIndex` in voting order (0 = votes first). */
export const votingPosition = (
  seatIndex: number,
  nomineeIndex: number,
  seatCount: number,
): number => (seatIndex - 1 + seatCount - nomineeIndex) % seatCount;

/** Whether a seat's vote is not yet locked in. */
export const canStillVote = (
  seatIndex: number,
  nomineeIndex: number,
  lockedUpTo: number,
  seatCount: number,
): boolean =>
  votingPosition(seatIndex, nomineeIndex, seatCount) >= lockedUpTo - 1;

/** Seats in voting order: the seat after the nominee first, the nominee last. */
export const votingOrder = (seats: SeatId[], nominee: SeatId): SeatId[] => {
  const i = seats.indexOf(nominee);
  return [...seats.slice(i + 1), ...seats.slice(0, i + 1)];
};

/** Seats whose votes count so far: all while nothing is locked, else the locked ones. */
export const countedSeats = (state: Pick<GameData, "public">): SeatId[] => {
  const nomination = state.public.nomination;
  if (!nomination) return [];
  const order = votingOrder(state.public.seats, nomination.nominee);
  return nomination.lockedUpTo
    ? order.slice(0, nomination.lockedUpTo - 1)
    : order;
};

/** Total votes counted so far; a two-vote seat's ballot counts 2. */
export const voteCount = (
  state: Pick<GameData, "public" | "ballots">,
): number =>
  countedSeats(state).reduce((n, s) => n + (state.ballots.votes[s] ?? 0), 0);

/** Votes needed to pass: half the living (everyone, for an exile) rounded up. */
export const majority = (
  state: Pick<GameData, "public">,
  exile: boolean,
): number => {
  const { seats, seatsById } = state.public;
  const voters = seats.filter((s) => exile || !seatsById[s].isDead).length;
  return Math.ceil(voters / 2);
};

/** Exiles are for Travellers, who are public. */
export const isExile = (
  state: Pick<GameData, "public">,
  nominee: SeatId,
): boolean => state.public.seatsById[nominee]?.travellerRole != null;

// ------------------------------------------------------------- the block (#297)

/**
 * Who a day's nominations put on the block, by the standard execution rules:
 * a nominee goes on the block with at least the majority of their vote (half
 * the living, rounded up: `VoteRecord.majority`, taken when the vote ended)
 * and strictly more votes than anyone else that day. Tying the highest count
 * takes everyone off the block. A nomination short of its majority changes
 * nothing, and exiles (Travellers) never count.
 */
export interface DayBlock {
  /** Index in the records of the nomination now on the block, or null. */
  index: number | null;
  /** The highest count that reached its majority that day, or null. */
  highest: number | null;
  /** Whether that highest count is tied, leaving nobody on the block. */
  tied: boolean;
}

/**
 * The block at the end of each day the records cover, by day number
 * (`VoteRecord.day`, the phase number: night N and the day after it share N,
 * so each night starts a day with nobody on the block). Records saved
 * before `day` was recorded (#67) have none and are left out: they are from
 * earlier days than any recorded now.
 */
export function dayBlocks(
  records: readonly VoteRecord[],
): Map<number, DayBlock> {
  const days = new Map<number, DayBlock>();
  records.forEach((r, i) => {
    if (!Number.isInteger(r.day) || r.kind === "exile") return;
    const day = days.get(r.day) ?? { index: null, highest: null, tied: false };
    days.set(r.day, day);
    if (r.count < r.majority) return;
    if (day.highest === null || r.count > day.highest) {
      Object.assign(day, { index: i, highest: r.count, tied: false });
    } else if (r.count === day.highest) {
      Object.assign(day, { index: null, tied: true });
    }
  });
  return days;
}

/** Today's block, and what the next execution nomination needs. */
export interface BlockStatus {
  /** Who is on the block today, with their count, or nobody. */
  onBlock: { seat: SeatId; name: string; votes: number } | null;
  /** The highest count today that reached its majority, or null. */
  highest: number | null;
  /** Whether `highest` is tied: nobody is on the block. */
  tied: boolean;
  /** Half the living now, rounded up. */
  threshold: number;
  /** Votes that tie the highest (taking everyone off the block), or null. */
  toTie: number | null;
  /** Votes that put a nominee on the block now. */
  toBlock: number;
}

/**
 * Today's block from the vote history (`grimoire.voteHistory`, which only
 * storytellers' views hold) and the living count now. Takes a `GameState` or
 * a `GameView`; without a grimoire (a player's view) there is no history,
 * so it reports nobody on the block: callers show it to storytellers only.
 */
export function blockStatus(
  state: Pick<GameData, "public" | "grimoire">,
): BlockStatus {
  const records = state.grimoire?.voteHistory ?? [];
  const today = dayBlocks(records).get(state.public.phase.number);
  const record = today?.index != null ? records[today.index] : null;
  const highest = today?.highest ?? null;
  const threshold = majority(state, false);
  return {
    onBlock: record && {
      seat: record.nominee,
      name: record.nomineeName,
      votes: record.count,
    },
    highest,
    tied: today?.tied ?? false,
    threshold,
    // a tie needs the majority too; the living only grow by a rare revival
    toTie: highest !== null && highest >= threshold ? highest : null,
    toBlock: Math.max(threshold, (highest ?? 0) + 1),
  };
}

/** What a nomination's count would do to the block if it were recorded. */
export type BlockOutcome = "block" | "tie" | "none" | "exile";

export function blockOutcome(
  status: BlockStatus,
  count: number,
  exile: boolean,
): BlockOutcome {
  if (exile) return "exile";
  if (count >= status.toBlock) return "block";
  if (count === status.toTie) return "tie";
  return "none";
}
