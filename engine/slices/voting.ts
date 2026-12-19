import {
  command,
  reject,
  requireSeat,
  storyteller,
  system,
  validId,
  type Slice,
} from "../core.ts";
import { boolean, integer, literal, optional } from "../validate.ts";
import { isStoryteller, occupies, seatDisplayName } from "../state.ts";
import { roshamboUndecided } from "./roshambo.ts";
import type {
  Actor,
  GameState,
  MemberId,
  Nomination,
  SeatId,
} from "../types.ts";
import {
  barredByVoudon,
  canStillVote,
  countedSeats,
  ghostVotesSpent,
  isExile,
  majority,
  seatVoteWeight,
  spendsGhostVote,
  voteCount,
  votesSecret,
} from "../votes.ts";

export const COUNTDOWN_MS = 4000;
export const MIN_SPEED_MS = 500;
export const MAX_SPEED_MS = 4000;
/** The latest timestamp a Date can hold, in ms. */
export const MAX_TIMESTAMP = 8.64e15;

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
  /**
   * Closes the nomination. `at` is the host's timestamp (ms since the epoch),
   * stored on the record; the engine never reads the clock. `record` says
   * whether to add it to the vote history; by default only a vote that ran to
   * the end (every seat locked) is recorded, as in the old app.
   */
  | { type: "endNomination"; at?: number; record?: boolean };

const open = (draft: GameState): Nomination =>
  draft.public.nomination ?? reject("there is no nomination");

/**
 * The ghost vote rule (`canVote` in the old Vote.vue): a dead seat that has
 * used its ghost vote can't vote, except on an exile (Travellers are public)
 * or when it is exempt from vote tokens (`spendsGhostVote`). Storytellers
 * can still set any seat's vote.
 */
const cannotVote = (
  state: GameState,
  seat: SeatId,
  nomination: Nomination,
): boolean =>
  state.public.seatsById[seat].ghostVoteUsed &&
  spendsGhostVote(state, seat) &&
  !isExile(state, nomination.nominee);

/**
 * Sets `seat`'s ballot in the open nomination by the rules of `vote`: a seat
 * with one vote can't vote 2; players (not storytellers) can't vote with a
 * used ghost vote or once their seat is locked; and under the Voudon's
 * rules (#350) only the Voudon and the dead vote, whoever sets the ballot
 * (a storyteller who disagrees switches the rules off from the Voudon's
 * token). Shared with `raiseHand`,
 * which during a nomination is the seat's vote (#291). Who may send it
 * (a storyteller, or the seat's occupant) is each command's `allowed`.
 */
export function castVote(
  draft: GameState,
  actor: Actor,
  seat: SeatId,
  value: 0 | 1 | 2,
): void {
  requireSeat(draft, seat);
  const nomination = open(draft);
  const { seats } = draft.public;
  if (value === 2 && seatVoteWeight(draft, seat) < 2) {
    reject("this seat has one vote");
  }
  if (value > 0 && barredByVoudon(draft, seat)) {
    reject("only the Voudon and the dead vote");
  }
  if (!isStoryteller(draft, actor) && cannotVote(draft, seat, nomination)) {
    reject("this seat has used its ghost vote");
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
}

export const votingSlice: Slice<VotingCommand> = {
  nominate: {
    validate: command("nominate", { nominator: validId, nominee: validId }),
    allowed: storyteller,
    apply({ draft, effects, command: { nominator, nominee } }) {
      requireSeat(draft, nominator);
      requireSeat(draft, nominee);
      if (draft.public.nomination) reject("a nomination is already open");
      if (draft.public.pick) reject("close the pick vote first");
      // a roshambo can't run during a nomination (#352)
      if (roshamboUndecided(draft)) {
        reject("finish or cancel the roshambo first");
      }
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
      // every hand starts down: during a nomination a seat's hand is its
      // ballot (raiseHand votes), so a hand raised before can't vote (#291).
      // Storytellers' own hands (#277) never vote and stay as they are.
      for (const s of Object.values(draft.public.seatsById)) {
        s.handRaised = false;
      }
      effects.push({
        type: "analytics",
        event: "nomination",
        params: { edition: draft.public.script.edition.id },
      });
    },
  },

  vote: {
    validate: command("vote", { seat: validId, value: literal(0, 1, 2) }),
    // a player votes for their own seat; storytellers can set any seat
    allowed: (state, actor, { seat }) =>
      isStoryteller(state, actor) || occupies(state, actor, seat),
    apply({ draft, actor, command: { seat, value } }) {
      castVote(draft, actor, seat, value);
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

  // Closes the nomination, recording it (counted votes only) if it ran to the
  // end or `record` says so. Allowed at any point, finished or not; a
  // nomination open when night falls is simply ended by the storyteller.
  // Seats can't be removed mid-vote (see seats.ts).
  //
  // Recording an execution vote spends the ghost vote of every dead seat
  // whose counted vote was 1 or 2 (#361), in this same command; a nomination
  // closed unrecorded spends nothing. The storyteller can restore a token by
  // hand (`setGhostVoteUsed`). The spent token is public at once, as a
  // physical token is: it shows that a dead player voted, never how anyone
  // else did. While votes are secret (`votesSecret`: the Secret Vote setting
  // or the Organ Grinder, #356) it shows to players and spectators only at
  // nightfall (`grimoire.secretGhostVotes`, engine/view.ts), each player
  // seeing their own at once.
  endNomination: {
    validate: command("endNomination", {
      at: optional(integer({ min: 0, max: MAX_TIMESTAMP })),
      record: optional(boolean),
    }),
    allowed: storyteller,
    apply({ draft, effects, command: { at, record } }) {
      const nomination = open(draft);
      const finished = nomination.lockedUpTo > draft.public.seats.length;
      if (record ?? finished) {
        const secret = votesSecret(draft);
        for (const seat of ghostVotesSpent(draft)) {
          draft.public.seatsById[seat].ghostVoteUsed = true;
          if (secret) draft.grimoire.secretGhostVotes.push(seat);
        }
        addRecord(draft, nomination, at);
      }
      draft.public.nomination = null;
      draft.ballots = { votes: {} };
      effects.push({ type: "voteClock", action: "cancel" });
    },
  },
};

/**
 * Vote tokens a secret vote spent today (#356) stay hidden from players
 * only while they're spent: one the storyteller gives back (by hand, the
 * Ferryman) or that a new game, an import or a removed seat clears drops
 * out. Nightfall reveals them all (setPhase). Runs after every command.
 */
export function settleSecretGhostVotes(draft: GameState): void {
  const { seatsById } = draft.public;
  const list = draft.grimoire.secretGhostVotes;
  const kept = list.filter(
    (seat, i) =>
      Object.hasOwn(seatsById, seat) &&
      seatsById[seat].ghostVoteUsed &&
      list.indexOf(seat) === i,
  );
  if (kept.length !== list.length) draft.grimoire.secretGhostVotes = kept;
}

function addRecord(draft: GameState, nomination: Nomination, at?: number) {
  const name = (seat: SeatId) => seatDisplayName(draft, seat);
  const occupant = (seat: SeatId) => draft.public.seatsById[seat].occupant;
  const exile = isExile(draft, nomination.nominee);
  const votes: Record<SeatId, 0 | 1 | 2> = {};
  const voters: string[] = [];
  const voterMembers: (MemberId | null)[] = [];
  for (const seat of countedSeats(draft)) {
    const value = draft.ballots.votes[seat];
    if (value === undefined) continue;
    votes[seat] = value;
    for (let i = 0; i < value; i++) {
      voters.push(name(seat));
      voterMembers.push(occupant(seat));
    }
  }
  draft.grimoire.voteHistory.push({
    nominator: nomination.nominator,
    nominee: nomination.nominee,
    nominatorName: name(nomination.nominator),
    nomineeName: name(nomination.nominee),
    nominatorMember: occupant(nomination.nominator),
    nomineeMember: occupant(nomination.nominee),
    day: draft.public.phase.number,
    votes,
    voters,
    voterMembers,
    count: voteCount(draft),
    majority: majority(draft, exile),
    kind: exile ? "exile" : "execution",
    secret: votesSecret(draft),
    ...(at === undefined ? {} : { at }),
  });
}
