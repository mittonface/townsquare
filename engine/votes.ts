/**
 * Vote maths: voting order, counting and who can still vote. Voting starts
 * with the seat after the nominee and ends with the nominee. `lockedUpTo`
 * counts locked seats in that order: 0 means nothing is locked (every vote
 * counts), 1 means voting has just begun, and `seatCount + 1` means every
 * seat is locked and the vote is finished.
 */
import type { GameData, SeatId } from "./types.ts";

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
