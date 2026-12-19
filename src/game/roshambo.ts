/**
 * Roshambo (#352) as the app shows it: who is playing, whether the viewer is
 * one of them, and what to say about the latest round. Pure; the engine
 * (engine/slices/roshambo.ts) runs the game and keeps choices hidden.
 */
import type {
  GameView,
  Roshambo,
  RoshamboChoice,
  RoshamboSide,
  SeatId,
} from "../../engine/index.ts";
import { isStoryteller, seatName } from "./helpers.ts";

export const ROSHAMBO_CHOICES: readonly RoshamboChoice[] = [
  "rock",
  "paper",
  "scissors",
];

export const CHOICE_LABELS: Record<RoshamboChoice, string> = {
  rock: "Rock",
  paper: "Paper",
  scissors: "Scissors",
};

/** Font Awesome icons for each choice. */
export const CHOICE_ICONS: Record<RoshamboChoice, string> = {
  rock: "hand-back-fist",
  paper: "hand",
  scissors: "hand-scissors",
};

/** The Psychopath's character id: their token offers Start roshambo. */
export const PSYCHOPATH = "psychopath";

/** The viewer's side in the roshambo, or null if they aren't playing. */
export function mySide(view: GameView): RoshamboSide | null {
  const r = view.public.roshambo;
  const me = view.me?.id;
  if (!r || !me) return null;
  if (r.players.a === me) return "a";
  if (r.players.b === me) return "b";
  return null;
}

/** Each side's name on screen. */
export function roshamboNames(
  view: GameView,
  r: Roshambo,
): Record<RoshamboSide, string> {
  return {
    a: seatName(view, r.a),
    b: seatName(view, r.b),
  };
}

/** May the viewer choose now? A player in it, before they've chosen. */
export function canChooseRoshambo(view: GameView): boolean {
  const r = view.public.roshambo;
  const side = mySide(view);
  return !!r && side !== null && r.winner === null && !r.chosen[side];
}

/**
 * Can the storyteller start a roshambo from this seat's token? By day, with
 * no nomination or pick vote open, on a player's seat whose character is
 * the Psychopath.
 */
export function canStartRoshambo(view: GameView, seat: SeatId): boolean {
  if (!isStoryteller(view)) return false;
  const { phase, nomination, pick } = view.public;
  if (phase.time !== "day" || nomination || pick) return false;
  if (!isPlayerSeat(view, seat)) return false;
  return view.grimoire?.roles[seat]?.roleId === PSYCHOPATH;
}

/** A seat with a player in it: who can take part in a roshambo. */
export function isPlayerSeat(view: GameView, seat: SeatId): boolean {
  const occupant = view.public.seatsById[seat]?.occupant;
  return (
    !!occupant &&
    view.members.some((m) => m.id === occupant && m.kind === "player")
  );
}

/** The latest round's outcome, in words. */
export function roundResult(view: GameView, r: Roshambo): string | null {
  const last = r.last;
  if (!last) return null;
  if (!last.winner) return "A tie! Choose again.";
  return `${roshamboNames(view, r)[last.winner]} wins!`;
}
