/**
 * Pure vote maths. Seats are indices into the players array; voting starts
 * with the seat after the nominee and ends with the nominee.
 */

/**
 * Seat indices in voting order: the seat after the nominee first,
 * the nominee last.
 */
export const seatOrderFromNominee = (nomineeIndex, playerCount) => {
  const seats = Array.from({ length: playerCount }, (_, i) => i);
  return [
    ...seats.slice(nomineeIndex + 1),
    ...seats.slice(0, nomineeIndex + 1),
  ];
};

/**
 * Total votes counted so far.
 * lockedVote 0 means nothing is locked yet and every vote counts;
 * otherwise only the first (lockedVote - 1) seats in voting order count.
 */
export const countVotes = ({
  votes,
  nomineeIndex,
  lockedVote,
  playerCount,
}) => {
  const order = seatOrderFromNominee(nomineeIndex, playerCount);
  const counted = lockedVote ? order.slice(0, lockedVote - 1) : order;
  return counted.reduce((sum, seat) => sum + (votes[seat] || 0), 0);
};

/**
 * Whether the seat's vote has not yet been locked in.
 */
export const canSeatStillVote = ({
  seatIndex,
  nomineeIndex,
  lockedVote,
  playerCount,
}) => {
  const adjusted = (seatIndex - 1 + playerCount - nomineeIndex) % playerCount;
  return adjusted >= lockedVote - 1;
};
