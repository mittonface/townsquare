import { command, storyteller, type Slice } from "../core.ts";
import { createGame } from "../state.ts";

/** The end of the game. */
export type EndgameCommand = { type: "revealGrimoire" } | { type: "resetGame" };

export const endgameSlice: Slice<EndgameCommand> = {
  revealGrimoire: {
    validate: command("revealGrimoire", {}),
    allowed: storyteller,
    apply({ draft }) {
      draft.grimoire.revealed = true;
    },
  },

  // A new game with the same members, seats, occupants, script and Fabled/Loric. Notebooks
  // are the players' own, so they stay.
  resetGame: {
    validate: command("resetGame", {}),
    allowed: storyteller,
    apply({ draft }) {
      const fresh = createGame();
      draft.grimoire = fresh.grimoire;
      draft.told = fresh.told;
      draft.ballots = fresh.ballots;
      draft.public.nomination = null;
      draft.public.markedSeat = null;
      draft.public.phase = fresh.public.phase;
      for (const seat of Object.values(draft.public.seatsById)) {
        seat.travellerRole = null;
        seat.isDead = false;
        seat.ghostVoteUsed = false;
        seat.hasTwoVotes = false;
        seat.handRaised = false;
      }
    },
  },
};
