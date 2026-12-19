/**
 * The pick vote (#355, #358): one "pick a player with a countdown" mechanism
 * for the Boomdandy's pointing vote and the Fiddler's pick-a-winner vote
 * (engine/slices/picks.ts). Pure helpers for PickVote, PickSeat, PickArrows,
 * the token menu and the NPC token menu: what the viewer may do, and the
 * wording, which is all that differs between the two.
 */
import { pickLocked, pickTally } from "../../engine/index.ts";
import type {
  Command,
  GameView,
  PickKind,
  PickTally,
  PickVote,
  RoleId,
  SeatId,
} from "../../engine/index.ts";
import { isStoryteller, mySeat, seatName } from "./helpers.ts";

export interface PickWording {
  /** The panel's title and the menus' "Start ..." item. */
  title: string;
  /** What the players are told to do. */
  prompt: string;
  /** The seat button's label for a player: "Point at Alice". */
  action: (name: string) => string;
  /** What a candidate's count is: "2 pointing", "2 choose". */
  count: (n: number) => string;
  /** The locked result with one most picked. */
  winner: (name: string, n: number) => string;
  /** Nobody picked anyone. */
  none: string;
}

const plural = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;

export const PICK_WORDING: Record<PickKind, PickWording> = {
  boomdandy: {
    title: "Boomdandy vote",
    prompt: "Point at a player: the most pointed at dies.",
    action: (name) => `Point at ${name}`,
    count: (n) => `${n} pointing`,
    winner: (name, n) => `Most pointed at: ${name} (${n})`,
    none: "Nobody pointed at anyone",
  },
  fiddler: {
    title: "Fiddler vote",
    prompt: "Choose which of these two players wins.",
    action: (name) => `Choose ${name} to win`,
    count: (n) => plural(n, "vote", "votes"),
    winner: (name, n) => `${name} wins (${plural(n, "vote", "votes")})`,
    none: "Nobody chose a winner",
  },
};

/** The character whose token starts each kind of pick vote. */
export const PICK_ROLE: Record<PickKind, RoleId> = {
  boomdandy: "boomdandy",
  fiddler: "fiddler",
};

/**
 * Can the viewer start (or start over) a pick vote now? A storyteller, by
 * day, with no nomination or undecided roshambo (#352): the engine's rules.
 */
export function canStartPickVote(view: GameView): boolean {
  const roshambo = view.public.roshambo;
  return (
    isStoryteller(view) &&
    view.public.phase.time === "day" &&
    !view.public.nomination &&
    !(roshambo && roshambo.winner === null)
  );
}

/**
 * The token menu's "Start Boomdandy vote" (#355): on the seat the grimoire
 * says is the Boomdandy.
 */
export function canStartBoomdandyVote(view: GameView, seat: SeatId): boolean {
  return (
    canStartPickVote(view) &&
    view.grimoire?.roles[seat]?.roleId === PICK_ROLE.boomdandy
  );
}

/** The open pick vote, if any. */
export const openPick = (view: GameView): PickVote | null =>
  view.public.pick ?? null;

/** The viewer's seat, if they pick in the open vote (a seated player). */
export function myPickerSeat(view: GameView): SeatId | null {
  if (!openPick(view) || view.me?.kind !== "player") return null;
  return mySeat(view);
}

/** Can the viewer pick (or change their pick) now? */
export function canPick(view: GameView): boolean {
  const pick = openPick(view);
  return !!pick && !pickLocked(pick) && myPickerSeat(view) !== null;
}

/** Whom the viewer picks, or null. */
export function myPick(view: GameView): SeatId | null {
  const seat = myPickerSeat(view);
  const pick = openPick(view);
  if (!seat || !pick) return null;
  return Object.hasOwn(pick.picks, seat) ? pick.picks[seat] : null;
}

/**
 * The command for the viewer clicking `target`: pick it, or take the pick
 * back if it is already theirs. Null when they can't pick it.
 */
export function pickCommand(view: GameView, target: SeatId): Command | null {
  const seat = myPickerSeat(view);
  const pick = openPick(view);
  if (!seat || !pick || !canPick(view) || !pick.candidates.includes(target)) {
    return null;
  }
  return {
    type: "pick",
    seat,
    target: myPick(view) === target ? null : target,
  };
}

/** Who points at whom, for the arrows: every pick but a seat's own. */
export function pickArrows(view: GameView): { from: SeatId; to: SeatId }[] {
  const pick = openPick(view);
  if (!pick) return [];
  return view.public.seats
    .filter((s) => Object.hasOwn(pick.picks, s) && pick.picks[s] !== s)
    .map((from) => ({ from, to: pick.picks[from] }));
}

export interface PickStatus {
  kind: PickKind;
  wording: PickWording;
  locked: boolean;
  remaining: number;
  tally: PickTally;
  /** Each candidate with its name and count, in seating order. */
  candidates: { seat: SeatId; name: string; count: number }[];
  /** The result once locked, as a sentence; null while counting down. */
  result: string | null;
}

/** A seat's name for the pick vote's sentences. */
const nameOf = (view: GameView, seat: SeatId) =>
  seatName(view, seat) || "Empty seat";

/** Everything the pick vote's panel shows, or null with none open. */
export function pickStatus(view: GameView): PickStatus | null {
  const pick = openPick(view);
  if (!pick) return null;
  const wording = PICK_WORDING[pick.kind];
  const tally = pickTally(pick);
  const locked = pickLocked(pick);
  let result: string | null = null;
  if (locked) {
    const names = tally.top.map((s) => nameOf(view, s));
    if (!names.length) result = wording.none;
    else if (tally.tied) {
      result = `Tie: ${names.join(" and ")}, ${tally.highest} each`;
    } else result = wording.winner(names[0], tally.highest);
  }
  return {
    kind: pick.kind,
    wording,
    locked,
    remaining: pick.remaining,
    tally,
    candidates: pick.candidates.map((seat) => ({
      seat,
      name: nameOf(view, seat),
      count: tally.counts[seat] ?? 0,
    })),
    result,
  };
}

/**
 * The storyteller choosing the Fiddler's two contenders (#358): `chosen`
 * with `seat` added, or taken out again if it was there. Never more than two.
 */
export function toggleContender(chosen: SeatId[], seat: SeatId): SeatId[] {
  if (chosen.includes(seat)) return chosen.filter((s) => s !== seat);
  return [...chosen, seat].slice(-2);
}
