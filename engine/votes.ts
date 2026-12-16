/**
 * Vote order maths. Voting starts with the seat after the nominee and ends
 * with the nominee. `lockedUpTo` counts locked seats in that order (0 = none).
 */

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
