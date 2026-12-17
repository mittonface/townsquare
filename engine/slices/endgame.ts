import { command, reject, storyteller, type Slice } from "../core.ts";
import { gameRecord } from "../result.ts";
import { createGame } from "../state.ts";
import type { Side } from "../types.ts";
import { literal } from "../validate.ts";

/** The end of the game. */
export type EndgameCommand =
  | { type: "revealGrimoire" }
  | { type: "endGame"; winner: Side }
  | { type: "resetGame" };

export const endgameSlice: Slice<EndgameCommand> = {
  revealGrimoire: {
    validate: command("revealGrimoire", {}),
    allowed: storyteller,
    apply({ draft }) {
      draft.grimoire.revealed = true;
    },
  },

  // Records who won (public: everyone learns it) and hands the host the game's
  // history as a `gameEnded` effect. Once per game; it doesn't reveal the
  // grimoire (revealGrimoire does) and the game stays playable until resetGame.
  endGame: {
    validate: command("endGame", { winner: literal("good", "evil") }),
    allowed: storyteller,
    apply({ draft, effects, command: { winner } }) {
      if (draft.public.result) reject("the game has already ended");
      if (draft.public.nomination) reject("end the nomination first");
      draft.public.result = { winner };
      effects.push({ type: "gameEnded", ...gameRecord(draft, winner) });
    },
  },

  // A new game with the same members, seats, occupants, script and Fabled/Loric. Notebooks
  // are the players' own, so they stay. The result is cleared and the game
  // number goes up, so the next endGame is a new entry in history.
  resetGame: {
    validate: command("resetGame", {}),
    allowed: storyteller,
    apply({ draft, effects }) {
      // the host's vote clock stops with the nomination (#162)
      if (draft.public.nomination) {
        effects.push({ type: "voteClock", action: "cancel" });
      }
      const fresh = createGame();
      draft.grimoire = fresh.grimoire;
      draft.told = fresh.told;
      draft.ballots = fresh.ballots;
      draft.public.nomination = null;
      draft.public.markedSeat = null;
      draft.public.phase = fresh.public.phase;
      draft.public.result = null;
      draft.gameNumber += 1;
      draft.chat = {}; // each game its own chat (history has the old one)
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
