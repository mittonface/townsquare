/**
 * Roshambo (#352): rock-paper-scissors between the players in two seats,
 * for the Psychopath ("if executed, you only die if you lose roshambo"),
 * or any house rule. The storytellers start, restart and cancel it; only
 * the two players choose. The app runs the game and never decides a death.
 *
 * Fairness: an unrevealed choice lives in `GameState.roshamboChoices`, a
 * partition no view holds except the chooser's own (`view.ts`): not other
 * players, not spectators, **not storytellers**. Everyone sees only who has
 * chosen. The second choice reveals both at once, to everyone, in
 * `public.roshambo.last`, in the same update. A choice locks on submit: it
 * can't be changed, so nobody can react to the other locking in.
 *
 * A tie starts the next round. It is day-only: nightfall ends it, and it
 * can't run while a nomination or a pick vote (#355) is open: it can't
 * start during one, neither can open while one is undecided, and opening
 * one closes a finished roshambo. It also ends when either
 * player leaves their seat, the seat goes, or they stop being a player
 * (`settleRoshambo`, which `apply` runs after every command).
 */
import { command, reject, requireSeat, storyteller, validId } from "../core.ts";
import type { Slice } from "../core.ts";
import { actorKind } from "../state.ts";
import type {
  GameState,
  Roshambo,
  RoshamboChoice,
  RoshamboSide,
  SeatId,
} from "../types.ts";
import { literal } from "../validate.ts";

export type RoshamboCommand =
  /** Start (or restart) a roshambo between the players in seats `a` and `b`. */
  | { type: "startRoshambo"; a: SeatId; b: SeatId }
  /** A participant's choice for this round; locks on submit. */
  | { type: "chooseRoshambo"; choice: RoshamboChoice }
  /** Cancel it, or close a finished one. */
  | { type: "endRoshambo" };

export const ROSHAMBO_CHOICES: readonly RoshamboChoice[] = [
  "rock",
  "paper",
  "scissors",
];

/** What each choice beats. */
const BEATS: Record<RoshamboChoice, RoshamboChoice> = {
  rock: "scissors",
  paper: "rock",
  scissors: "paper",
};

/** Who wins a round: side "a", side "b", or null for a tie. */
export const roshamboWinner = (
  a: RoshamboChoice,
  b: RoshamboChoice,
): RoshamboSide | null => (a === b ? null : BEATS[a] === b ? "a" : "b");

/** The occupant of `seat` if they are a player, else null. */
const playerIn = (state: GameState, seat: SeatId) => {
  const occupant = state.public.seatsById[seat].occupant;
  return occupant !== null && state.members[occupant]?.kind === "player"
    ? occupant
    : null;
};

/**
 * End a roshambo that can no longer run, and keep the hidden choices to
 * exactly the undecided round's: nightfall, an open nomination, or a
 * participant who left their seat, lost it, or isn't a player any more ends
 * it. `apply` runs it after every command.
 */
export function settleRoshambo(state: GameState): void {
  const r = state.public.roshambo;
  if (r && !stillPlayable(state, r)) state.public.roshambo = null;
  const live = state.public.roshambo;
  const choices = state.roshamboChoices;
  if (!live || live.winner !== null) {
    if (Object.keys(choices).length) state.roshamboChoices = {};
    return;
  }
  for (const member of Object.keys(choices)) {
    if (member !== live.players.a && member !== live.players.b) {
      delete choices[member];
    }
  }
}

function stillPlayable(state: GameState, r: Roshambo): boolean {
  const { phase, nomination, pick, seatsById } = state.public;
  if (phase.time !== "day" || nomination || pick) return false;
  return (["a", "b"] as const).every(
    (side) =>
      Object.hasOwn(seatsById, r[side]) &&
      playerIn(state, r[side]) === r.players[side],
  );
}

/** Is a roshambo under way, still waiting for choices? */
export const roshamboUndecided = (state: GameState): boolean =>
  !!state.public.roshambo && state.public.roshambo.winner === null;

export const roshamboSlice: Slice<RoshamboCommand> = {
  // The storyteller picks both seats (the Psychopath's, then the opponent's).
  // Starting again replaces any roshambo, finished or not: a restart.
  startRoshambo: {
    validate: command("startRoshambo", { a: validId, b: validId }),
    allowed: storyteller,
    apply({ draft, command: { a, b } }) {
      requireSeat(draft, a);
      requireSeat(draft, b);
      if (a === b) reject("choose two different seats");
      if (draft.public.phase.time !== "day") reject("roshambo is by day only");
      if (draft.public.nomination) reject("end the nomination first");
      if (draft.public.pick) reject("close the pick vote first");
      const pa = playerIn(draft, a);
      const pb = playerIn(draft, b);
      if (pa === null || pb === null) reject("both seats need a player");
      draft.public.roshambo = {
        id: draft.version + 1,
        a,
        b,
        players: { a: pa!, b: pb! },
        chosen: { a: false, b: false },
        round: 1,
        last: null,
        winner: null,
      };
      draft.roshamboChoices = {};
    },
  },

  // Only the two players; the second choice reveals both, to everyone.
  chooseRoshambo: {
    validate: command("chooseRoshambo", {
      choice: literal("rock", "paper", "scissors"),
    }),
    allowed: (state, actor) => actorKind(state, actor) === "player",
    apply({ draft, actor, command: { choice } }) {
      const r = draft.public.roshambo ?? reject("there is no roshambo");
      const me = actor.kind === "member" ? actor.id : null;
      const side: RoshamboSide =
        me === r.players.a
          ? "a"
          : me === r.players.b
            ? "b"
            : reject("you aren't playing this roshambo");
      if (r.winner !== null) reject("this roshambo is over");
      if (r.chosen[side]) reject("you have already chosen");
      draft.roshamboChoices[me!] = choice;
      r.chosen[side] = true;
      if (!r.chosen.a || !r.chosen.b) return;
      // both in: reveal them together
      const ca = draft.roshamboChoices[r.players.a];
      const cb = draft.roshamboChoices[r.players.b];
      const winner = roshamboWinner(ca, cb);
      r.last = { round: r.round, a: ca, b: cb, winner };
      draft.roshamboChoices = {};
      if (winner) {
        r.winner = winner;
      } else {
        r.round += 1;
        r.chosen = { a: false, b: false };
      }
    },
  },

  endRoshambo: {
    validate: command("endRoshambo", {}),
    allowed: storyteller,
    apply({ draft }) {
      if (!draft.public.roshambo) reject("there is no roshambo");
      draft.public.roshambo = null;
      draft.roshamboChoices = {};
    },
  },
};
