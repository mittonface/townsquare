import {
  command,
  reject,
  requireSeat,
  storyteller,
  validId,
  type Slice,
} from "../core.ts";
import { gameRecord } from "../result.ts";
import { emptyBallots, emptyGrimoire, resetSeatTokens } from "../state.ts";
import type { GameState, SeatId, Side } from "../types.ts";
import { literal } from "../validate.ts";
import { emptyWraith } from "../wraith.ts";

/** The end of the game. */
export type EndgameCommand =
  | { type: "revealGrimoire" }
  | { type: "revealSeat"; seat: SeatId }
  | { type: "endGame"; winner: Side }
  | { type: "resetGame" };

/**
 * Keep `public.revealedRoles` (#242) a copy of the grimoire's characters of
 * exactly the revealed seats: every seat once the whole grimoire is
 * revealed. A seat that is gone, or has no character any more, drops out; a
 * revealed character the storytellers change shows its new value. `apply`
 * runs it after every command, so nothing else needs to.
 */
export function settleReveals(state: GameState): void {
  const { roles, revealed } = state.grimoire;
  const before = state.public.revealedRoles;
  const seats = revealed ? Object.keys(roles) : Object.keys(before);
  const after: GameState["public"]["revealedRoles"] = {};
  for (const seat of seats) {
    if (!Object.hasOwn(roles, seat)) continue;
    const { roleId, alignment } = roles[seat];
    after[seat] = { roleId, alignment };
  }
  if (JSON.stringify(after) !== JSON.stringify(before)) {
    state.public.revealedRoles = after;
  }
}

export const endgameSlice: Slice<EndgameCommand> = {
  // Reveal All: the whole grimoire (characters, reminders, bluffs; never the
  // vote history) to everyone, and every seat's character in
  // public.revealedRoles (settleReveals).
  revealGrimoire: {
    validate: command("revealGrimoire", {}),
    allowed: storyteller,
    apply({ draft }) {
      draft.grimoire.revealed = true;
    },
  },

  // One seat's character, to everyone (#242): the storyteller reveals the
  // roles one by one once the game has ended. Only that seat's character and
  // alignment become public, in public.revealedRoles; the rest of the
  // grimoire stays the storytellers'.
  revealSeat: {
    validate: command("revealSeat", { seat: validId }),
    allowed: storyteller,
    apply({ draft, command: { seat } }) {
      requireSeat(draft, seat);
      if (!draft.public.result) reject("end the game first");
      if (!Object.hasOwn(draft.grimoire.roles, seat)) {
        reject("that seat has no character");
      }
      const { roleId, alignment } = draft.grimoire.roles[seat];
      draft.public.revealedRoles[seat] = { roleId, alignment };
    },
  },

  // Records who won (public: everyone learns it) and hands the host the game's
  // history as a `gameEnded` effect. Once per game. It clears every player's
  // notebook (#242: their guesses make way for the real characters), but
  // doesn't reveal anything (revealSeat and revealGrimoire do), and the game
  // stays playable until resetGame.
  endGame: {
    validate: command("endGame", { winner: literal("good", "evil") }),
    allowed: storyteller,
    apply({ draft, effects, command: { winner } }) {
      if (draft.public.result) reject("the game has already ended");
      if (draft.public.nomination) reject("end the nomination first");
      draft.public.result = { winner };
      draft.notebooks = {};
      effects.push({ type: "gameEnded", ...gameRecord(draft, winner) });
    },
  },

  // A new game with the same members, seats, occupants, script and Fabled/Loric.
  // Notebooks are the players' own, so they stay (endGame cleared them). The
  // result and the revealed characters are cleared and the game number goes
  // up, so the next endGame is a new entry in history.
  resetGame: {
    validate: command("resetGame", {}),
    allowed: storyteller,
    apply({ draft, effects }) {
      // the host's vote clock stops with the nomination (#162)
      if (draft.public.nomination) {
        effects.push({ type: "voteClock", action: "cancel" });
      }
      // and the pick vote's countdown with the pick vote (#355)
      if (draft.public.pick) {
        effects.push({ type: "pickClock", action: "cancel" });
      }
      draft.grimoire = emptyGrimoire();
      draft.told = {};
      draft.shownGrimoires = {};
      draft.ballots = emptyBallots();
      draft.public.nomination = null;
      draft.public.markedSeat = null;
      draft.public.phase = { time: "day", number: 0 };
      draft.public.result = null;
      draft.public.revealedRoles = {};
      draft.public.timer = null;
      draft.public.pick = null;
      draft.public.picksRun = [];
      draft.public.roshambo = null; // #352
      draft.roshamboChoices = {};
      draft.wakes = []; // a new night log (#389)
      draft.wraith = emptyWraith(draft.wraith.catchChance, draft.wraith.style); // #354, #395
      draft.gameNumber += 1;
      draft.chat = {}; // each game its own chat (history has the old one)
      draft.public.whispers = [];
      resetSeatTokens(draft);
    },
  },
};
