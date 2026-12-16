import {
  command,
  reject,
  requireSeat,
  storyteller,
  system,
  validId,
  type Slice,
} from "../core.ts";
import { boolean, integer, literal } from "../validate.ts";
import { isStoryteller, occupies, seatDisplayName } from "../state.ts";
import type { GameState, Nomination, SeatId } from "../types.ts";
import {
  canStillVote,
  countedSeats,
  isExile,
  majority,
  voteCount,
} from "../votes.ts";

export const COUNTDOWN_MS = 4000;
export const MIN_SPEED_MS = 500;
export const MAX_SPEED_MS = 4000;

/**
 * Voting, and the vote clock. The engine never reads the clock: it returns
 * `voteClock` effects and the host sends `tickVote` (as `system`) when time is
 * up. `schedule` replaces any pending tick (one at a time, single-shot, not an
 * interval); `cancel` drops it. A tick that arrives when it shouldn't (paused,
 * stopped, finished) is ignored, so a late timer is harmless.
 */
export type VotingCommand =
  | { type: "nominate"; nominator: SeatId; nominee: SeatId }
  | { type: "vote"; seat: SeatId; value: 0 | 1 | 2 }
  | { type: "startVote"; countdown: boolean }
  | { type: "pauseVote" }
  | { type: "resumeVote" }
  | { type: "stopVote" }
  | { type: "setVotingSpeed"; ms: number }
  | { type: "tickVote" }
  | { type: "endNomination" };

const open = (draft: GameState): Nomination =>
  draft.public.nomination ?? reject("there is no nomination");

export const votingSlice: Slice<VotingCommand> = {
  nominate: {
    validate: command("nominate", { nominator: validId, nominee: validId }),
    allowed: storyteller,
    apply({ draft, command: { nominator, nominee } }) {
      requireSeat(draft, nominator);
      requireSeat(draft, nominee);
      if (draft.public.nomination) reject("a nomination is already open");
      draft.public.nomination = {
        nominator,
        nominee,
        inProgress: false,
        countingDown: false,
        paused: false,
        lockedUpTo: 0,
        speedMs: 1000,
      };
      draft.ballots = { votes: {} };
    },
  },

  vote: {
    validate: command("vote", { seat: validId, value: literal(0, 1, 2) }),
    // a player votes for their own seat; storytellers can set any seat
    allowed: (state, actor, { seat }) =>
      isStoryteller(state, actor) || occupies(state, actor, seat),
    apply({ draft, actor, command: { seat, value } }) {
      requireSeat(draft, seat);
      const nomination = open(draft);
      const { seats } = draft.public;
      if (value === 2 && !draft.public.seatsById[seat].hasTwoVotes) {
        reject("this seat has one vote");
      }
      if (
        !isStoryteller(draft, actor) &&
        !canStillVote(
          seats.indexOf(seat),
          seats.indexOf(nomination.nominee),
          nomination.lockedUpTo,
          seats.length,
        )
      ) {
        reject("this vote is locked");
      }
      draft.ballots.votes[seat] = value;
    },
  },

  startVote: {
    validate: command("startVote", { countdown: boolean }),
    allowed: storyteller,
    apply({ draft, effects, command: { countdown } }) {
      const nomination = open(draft);
      if (nomination.inProgress) reject("the vote has already started");
      nomination.inProgress = true;
      nomination.paused = false;
      nomination.countingDown = countdown;
      // with a countdown nothing is locked yet; the first tick locks seat 1
      nomination.lockedUpTo = countdown ? 0 : 1;
      effects.push({
        type: "voteClock",
        action: "schedule",
        afterMs: countdown ? COUNTDOWN_MS : nomination.speedMs,
      });
    },
  },

  pauseVote: {
    validate: command("pauseVote", {}),
    allowed: storyteller,
    apply({ draft, effects }) {
      const nomination = open(draft);
      if (!nomination.inProgress) reject("the vote isn't running");
      if (nomination.paused) reject("the vote is already paused");
      nomination.paused = true;
      effects.push({ type: "voteClock", action: "cancel" });
    },
  },

  resumeVote: {
    validate: command("resumeVote", {}),
    allowed: storyteller,
    apply({ draft, effects }) {
      const nomination = open(draft);
      if (!nomination.inProgress || !nomination.paused) {
        reject("the vote isn't paused");
      }
      nomination.paused = false;
      // a paused countdown starts over
      effects.push({
        type: "voteClock",
        action: "schedule",
        afterMs: nomination.countingDown ? COUNTDOWN_MS : nomination.speedMs,
      });
    },
  },

  stopVote: {
    validate: command("stopVote", {}),
    allowed: storyteller,
    apply({ draft, effects }) {
      const nomination = open(draft);
      nomination.inProgress = false;
      nomination.paused = false;
      nomination.countingDown = false;
      nomination.lockedUpTo = 0;
      effects.push({ type: "voteClock", action: "cancel" });
    },
  },

  setVotingSpeed: {
    validate: command("setVotingSpeed", {
      ms: integer({ min: MIN_SPEED_MS, max: MAX_SPEED_MS }),
    }),
    allowed: storyteller,
    apply({ draft, command: { ms } }) {
      const nomination = open(draft);
      if (!Number.isInteger(ms) || ms < MIN_SPEED_MS || ms > MAX_SPEED_MS) {
        reject(`speed must be ${MIN_SPEED_MS} to ${MAX_SPEED_MS} ms`);
      }
      // takes effect from the next tick, which schedules itself with this
      nomination.speedMs = ms;
    },
  },

  // The host's timer fired. Ignored (not rejected) unless the clock is running.
  tickVote: {
    validate: command("tickVote", {}),
    allowed: system,
    apply({ draft, effects }) {
      const nomination = draft.public.nomination;
      if (!nomination?.inProgress || nomination.paused) return;
      if (nomination.countingDown) {
        nomination.countingDown = false;
        nomination.lockedUpTo = 1;
      } else {
        nomination.lockedUpTo += 1;
      }
      if (nomination.lockedUpTo > draft.public.seats.length) {
        // every seat is locked: finished. The storyteller then ends the nomination.
        nomination.inProgress = false;
        return;
      }
      effects.push({
        type: "voteClock",
        action: "schedule",
        afterMs: nomination.speedMs,
      });
    },
  },

  // Records the nomination (counted votes only) and closes it. Allowed at any
  // point, finished or not; a nomination open when night falls is simply ended
  // by the storyteller. Seats can't be removed mid-vote (see seats.ts).
  endNomination: {
    validate: command("endNomination", {}),
    allowed: storyteller,
    apply({ draft, effects }) {
      const nomination = open(draft);
      const name = (seat: SeatId) => seatDisplayName(draft, seat);
      const exile = isExile(draft, nomination.nominee);
      const votes: Record<SeatId, 0 | 1 | 2> = {};
      const voters: string[] = [];
      for (const seat of countedSeats(draft)) {
        const value = draft.ballots.votes[seat];
        if (value === undefined) continue;
        votes[seat] = value;
        for (let i = 0; i < value; i++) voters.push(name(seat));
      }
      draft.grimoire.voteHistory.push({
        nominator: nomination.nominator,
        nominee: nomination.nominee,
        nominatorName: name(nomination.nominator),
        nomineeName: name(nomination.nominee),
        votes,
        voters,
        count: voteCount(draft),
        majority: majority(draft, exile),
        kind: exile ? "exile" : "execution",
        secret: draft.public.settings.secretVote,
      });
      draft.public.nomination = null;
      draft.ballots = { votes: {} };
      effects.push({ type: "voteClock", action: "cancel" });
    },
  },
};
