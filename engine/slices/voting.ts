import { reject, requireSeat, storyteller, type Slice } from "../core.ts";
import { isStoryteller, occupies } from "../state.ts";
import type { SeatId } from "../types.ts";
import { canStillVote } from "../votes.ts";

export type VotingCommand =
  | { type: "nominate"; nominator: SeatId; nominee: SeatId }
  | { type: "vote"; seat: SeatId; value: 0 | 1 | 2 }
  | { type: "endNomination" };

export const votingSlice: Slice<VotingCommand> = {
  nominate: {
    allowed: storyteller,
    apply({ draft, command: { nominator, nominee } }) {
      requireSeat(draft, nominator);
      requireSeat(draft, nominee);
      if (draft.public.nomination) reject("a nomination is already open");
      draft.public.nomination = {
        nominator,
        nominee,
        inProgress: false,
        lockedUpTo: 0,
        speedMs: 1000,
      };
      draft.ballots = { votes: {} };
    },
  },

  vote: {
    // a player votes for their own seat; storytellers can set any seat
    allowed: (state, actor, { seat }) =>
      isStoryteller(state, actor) || occupies(state, actor, seat),
    apply({ draft, actor, command: { seat, value } }) {
      requireSeat(draft, seat);
      const nomination = draft.public.nomination;
      if (!nomination) reject("there is no nomination");
      const { seats } = draft.public;
      if (value === 2 && !draft.public.seatsById[seat].hasTwoVotes) {
        reject("this seat has one vote");
      }
      if (
        !isStoryteller(draft, actor) &&
        !canStillVote(
          seats.indexOf(seat),
          seats.indexOf(nomination!.nominee),
          nomination!.lockedUpTo,
          seats.length,
        )
      ) {
        reject("this vote is locked");
      }
      draft.ballots.votes[seat] = value;
    },
  },

  endNomination: {
    allowed: storyteller,
    apply({ draft }) {
      const nomination = draft.public.nomination;
      if (!nomination) reject("there is no nomination");
      draft.grimoire.voteHistory.push({
        nominator: nomination!.nominator,
        nominee: nomination!.nominee,
        votes: draft.ballots.votes,
        secret: draft.public.settings.secretVote,
      });
      draft.public.nomination = null;
      draft.ballots = { votes: {} };
    },
  },
};
