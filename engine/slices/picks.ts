import {
  command,
  reject,
  requireSeat,
  storyteller,
  system,
  validId,
  type Slice,
} from "../core.ts";
import { isNight, occupies } from "../state.ts";
import { roshamboUndecided } from "./roshambo.ts";
import type { GameState, PickKind, PickVote, SeatId } from "../types.ts";
import { array, literal, nullable, optional } from "../validate.ts";

/**
 * Pick a player with a countdown (#355, #358): one mechanism for the
 * Boomdandy's pointing vote and the Fiddler's pick-a-winner vote.
 *
 * A storyteller starts it (`startPick`); every seated player, living or
 * dead, picks one candidate (`pick`) and may change it while a 10 to 1
 * countdown runs; at the end the picks lock and everyone sees the counts.
 * Picks are public and live, as pointing at the table is: nothing here is
 * secret. The storyteller resolves the result (marks the death, declares the
 * winner): the engine never kills anyone or ends the game.
 *
 * The countdown is a clock like the vote's: the engine returns `pickClock`
 * effects and the host sends `tickPick` (as `system`) a second later, once
 * per number. A tick that arrives when nothing counts down is ignored, so a
 * late timer is harmless.
 *
 * - **Boomdandy:** the candidates are the living seats when it starts.
 * - **Fiddler:** the two contenders the storyteller chose.
 *
 * It is a day event: refused at night, and nightfall ends it (settlePick). It
 * never runs during a nomination (startPick and nominate refuse).
 */
export type PickCommand =
  | {
      type: "startPick";
      kind: PickKind;
      /** The Fiddler's two contenders; never sent for the Boomdandy. */
      contenders?: SeatId[];
    }
  /** The sender's seat picks `target`, or nobody (null). */
  | { type: "pick"; seat: SeatId; target: SeatId | null }
  | { type: "tickPick" }
  /** Cancel or close the pick vote. */
  | { type: "endPick" };

/** The countdown starts here and locks at 0. */
export const PICK_SECONDS = 10;
/** One number of the countdown, ms. */
export const PICK_TICK_MS = 1000;
export const PICK_KINDS: readonly PickKind[] = ["boomdandy", "fiddler"];

/** How many pick each candidate, the most picked, and whether it's a tie. */
export interface PickTally {
  /** Every candidate's count, zeros included. */
  counts: Record<SeatId, number>;
  /** The highest count (0 when nobody picked). */
  highest: number;
  /** The candidates with the highest count; empty when nobody picked. */
  top: SeatId[];
  /** More than one candidate shares the highest count. */
  tied: boolean;
}

/** Count `pick`'s picks. Pure; for the engine's tests and the app alike. */
export function pickTally(pick: PickVote): PickTally {
  const counts: Record<SeatId, number> = {};
  for (const seat of pick.candidates) counts[seat] = 0;
  for (const target of Object.values(pick.picks)) {
    if (Object.hasOwn(counts, target)) counts[target] += 1;
  }
  const highest = Math.max(0, ...Object.values(counts));
  const top =
    highest === 0 ? [] : pick.candidates.filter((s) => counts[s] === highest);
  return { counts, highest, top, tied: top.length > 1 };
}

/** Is the countdown over (the picks locked)? */
export const pickLocked = (pick: PickVote): boolean => pick.remaining === 0;

const open = (draft: GameState): PickVote =>
  draft.public.pick ?? reject("there is no pick vote");

/** The candidates for `kind`, checked against the state. */
function candidatesFor(
  draft: GameState,
  kind: PickKind,
  contenders: SeatId[] | undefined,
): SeatId[] {
  const { seats, seatsById } = draft.public;
  if (kind === "boomdandy") {
    if (contenders !== undefined) reject("the Boomdandy has no contenders");
    const living = seats.filter((s) => !seatsById[s].isDead);
    if (!living.length) reject("nobody is alive to point at");
    return living;
  }
  if (contenders?.length !== 2) reject("choose two contenders");
  const [a, b] = contenders as SeatId[];
  requireSeat(draft, a);
  requireSeat(draft, b);
  if (a === b) reject("choose two different contenders");
  // in seating order, whichever was clicked first
  return seats.filter((s) => s === a || s === b);
}

/**
 * Keep the pick vote sound whatever else happened (`apply` runs it after
 * every command): nightfall ends it; a seat that is gone is no longer a
 * candidate nor a picker; a seat nobody sits in picks nobody; with no
 * candidates left (or one Fiddler contender) it ends.
 */
export function settlePick(state: GameState): void {
  const pick = state.public.pick;
  if (!pick) return;
  const { seatsById } = state.public;
  const exists = (seat: SeatId) => Object.hasOwn(seatsById, seat);
  if (isNight(state) || !pick.candidates.some(exists)) {
    state.public.pick = null;
    return;
  }
  if (!pick.candidates.every(exists)) {
    pick.candidates = pick.candidates.filter(exists);
    // the Fiddler is a contest of two: one gone ends it
    if (pick.kind === "fiddler" && pick.candidates.length < 2) {
      state.public.pick = null;
      return;
    }
  }
  for (const [picker, target] of Object.entries(pick.picks)) {
    if (
      !exists(picker) ||
      seatsById[picker].occupant === null ||
      !pick.candidates.includes(target)
    ) {
      delete pick.picks[picker];
    }
  }
}

export const pickSlice: Slice<PickCommand> = {
  // Starts the vote, or starts it over (a restart: the picks clear and the
  // countdown begins again at 10).
  startPick: {
    validate: command("startPick", {
      kind: literal("boomdandy", "fiddler"),
      contenders: optional(array(validId, { max: 2 })),
    }),
    allowed: storyteller,
    apply({ draft, effects, command: { kind, contenders } }) {
      if (isNight(draft)) reject("a pick vote is a day event");
      if (draft.public.nomination) reject("end the nomination first");
      // a roshambo can't run during a pick vote (#352)
      if (roshamboUndecided(draft)) {
        reject("finish or cancel the roshambo first");
      }
      draft.public.pick = {
        kind,
        candidates: candidatesFor(draft, kind, contenders),
        picks: {},
        remaining: PICK_SECONDS,
      };
      if (!draft.public.picksRun.includes(kind)) {
        draft.public.picksRun.push(kind);
      }
      effects.push({
        type: "pickClock",
        action: "schedule",
        afterMs: PICK_TICK_MS,
      });
    },
  },

  // A player picks for their own seat, living or dead. Storytellers and
  // spectators don't pick.
  pick: {
    validate: command("pick", { seat: validId, target: nullable(validId) }),
    allowed: (state, actor, { seat }) => occupies(state, actor, seat),
    apply({ draft, command: { seat, target } }) {
      const pick = open(draft);
      if (pickLocked(pick)) reject("the picks are locked");
      if (target === null) {
        delete pick.picks[seat];
        return;
      }
      if (!pick.candidates.includes(target))
        reject("that seat can't be picked");
      pick.picks[seat] = target;
    },
  },

  // The host's timer fired: one number down; at 0 the picks lock. Ignored
  // (not rejected) when nothing is counting down.
  tickPick: {
    validate: command("tickPick", {}),
    allowed: system,
    apply({ draft, effects }) {
      const pick = draft.public.pick;
      if (!pick || pickLocked(pick)) return;
      pick.remaining -= 1;
      if (!pickLocked(pick)) {
        effects.push({
          type: "pickClock",
          action: "schedule",
          afterMs: PICK_TICK_MS,
        });
      }
    },
  },

  // Cancels a running vote, or closes a finished one once the storyteller
  // has resolved it.
  endPick: {
    validate: command("endPick", {}),
    allowed: storyteller,
    apply({ draft, effects }) {
      open(draft);
      draft.public.pick = null;
      effects.push({ type: "pickClock", action: "cancel" });
    },
  },
};
