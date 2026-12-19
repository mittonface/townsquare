import {
  actorId,
  command,
  MAX_SEATS,
  reject,
  requireSeat,
  seatIndex,
  storyteller,
  emptySeat,
  vacate,
  validId,
  validName,
  type Slice,
} from "../core.ts";
import {
  isStoryteller,
  memberOf,
  newSeat,
  occupies,
  seatExists,
} from "../state.ts";
import type { GameState } from "../types.ts";
import type { SeatId } from "../types.ts";
import { array, boolean, integer, nullable, optional } from "../validate.ts";
import { GOD_OF_UG, ghostVoteExempt, seatVoteWeight } from "../votes.ts";
import { castVote } from "./voting.ts";

export { MAX_SEATS };

export type SeatCommand =
  | { type: "addSeat"; label?: string } // an empty seat, optionally labelled
  | { type: "addSeats"; count: number }
  // grow or shrink to `count` seats, removing only empty seats from the end
  | { type: "setSeatCount"; count: number }
  // an occupied seat only with `unseat: true`: its player stays, unseated
  | { type: "removeSeat"; seat: SeatId; unseat?: boolean }
  // the last seat with nobody in it and nothing in the grimoire
  | { type: "removeEmptySeat" }
  | { type: "setSeatLabel"; seat: SeatId; label: string }
  | { type: "claimSeat"; seat: SeatId | null }
  | { type: "setDead"; seat: SeatId; isDead: boolean }
  | { type: "raiseHand"; seat: SeatId; raised: boolean }
  | { type: "moveSeat"; seat: SeatId; toIndex: number }
  | { type: "swapSeats"; a: SeatId; b: SeatId }
  // the host picks the shuffle (the engine has no randomness) and passes it in
  | { type: "randomizeSeats"; order: SeatId[] }
  | { type: "clearSeats" }
  | { type: "setPronouns"; seat: SeatId; pronouns: string }
  | { type: "setGhostVoteUsed"; seat: SeatId; used: boolean }
  // the Ferryman's final day (#357): every dead seat's ghost vote comes back
  // at once; `announce` tells everyone (public.ghostVotesRestored)
  | { type: "restoreGhostVotes"; announce: boolean }
  | { type: "setTwoVotes"; seat: SeatId; hasTwoVotes: boolean }
  // the God of Ug's hat (#359): put it on a seat (passing it), or take it off
  | { type: "setUgHat"; seat: SeatId | null }
  | { type: "markSeat"; seat: SeatId | null }
  // the member stays; only the seat is freed
  | { type: "unseat"; seat: SeatId }
  | { type: "lowerHands" };

const noReorderDuringVote = (nomination: unknown) => {
  if (nomination) reject("can't reorder seats during a vote");
};

type Draft = GameState;

function addEmptySeats(draft: Draft, count: number): SeatId[] {
  if (draft.public.seats.length + count > MAX_SEATS) reject("too many seats");
  const added: SeatId[] = [];
  for (let i = 0; i < count; i++) {
    const id = `s${draft.nextId++}`;
    draft.public.seats.push(id);
    draft.public.seatsById[id] = newSeat(id);
    added.push(id);
  }
  return added;
}

/**
 * A seat that lost a second vote keeps one: a ballot of 2 becomes 1, unless
 * the seat still votes twice for another reason (`seatVoteWeight`).
 */
export function dropSecondVote(draft: Draft, seat: SeatId) {
  if (draft.ballots.votes[seat] === 2 && seatVoteWeight(draft, seat) < 2) {
    draft.ballots.votes[seat] = 1;
  }
}

/**
 * The Ug hat (#359) is only worn while the God of Ug is in play, and only by
 * a seat that exists: removing the God of Ug (removeNpc, or a new script or
 * imported game without it) or the wearer's seat takes it off, and its
 * second vote with it. Run after every command (engine/apply.ts).
 */
export function settleUgHat(draft: GameState): void {
  const wearer = draft.public.ugHat;
  if (wearer === null) return;
  const seated = seatExists(draft, wearer);
  if (seated && draft.public.npcs.includes(GOD_OF_UG)) return;
  draft.public.ugHat = null;
  if (seated) dropSecondVote(draft, wearer);
}

/** No occupant and nothing the storyteller has recorded against it. */
function isEmptySeat(state: GameState, id: SeatId): boolean {
  return (
    seatExists(state, id) &&
    !state.public.seatsById[id].occupant &&
    !state.public.seatsById[id].travellerRole &&
    !Object.hasOwn(state.grimoire.roles, id) &&
    !(state.grimoire.reminders[id]?.length > 0) &&
    !Object.hasOwn(state.grimoire.nightProgress, id)
  );
}

/** Forget a seat in each player's notebook (their guesses about it). */
export function forgetInNotebooks(draft: Draft, seat: SeatId) {
  for (const notebook of Object.values(draft.notebooks)) {
    delete notebook.roles[seat];
    delete notebook.reminders[seat];
    if (notebook.alignments) delete notebook.alignments[seat];
  }
}

/**
 * Remove a seat and everything that refers to it. Callers refuse during a
 * nomination, so there are no ballots, nominator or nominee to fix up, and
 * the vote history keeps the names it recorded. Conversations hold members,
 * not seats, so they are unaffected.
 */
function deleteSeat(draft: Draft, seat: SeatId) {
  draft.public.seats = draft.public.seats.filter((id) => id !== seat);
  delete draft.public.seatsById[seat];
  delete draft.grimoire.roles[seat];
  delete draft.grimoire.reminders[seat];
  delete draft.grimoire.nightProgress[seat];
  if (draft.public.markedSeat === seat) draft.public.markedSeat = null;
  forgetInNotebooks(draft, seat);
}

export const seatSlice: Slice<SeatCommand> = {
  addSeat: {
    validate: command("addSeat", { label: optional(validName) }),
    allowed: storyteller,
    apply({ draft, command: { label } }) {
      const [id] = addEmptySeats(draft, 1);
      if (label !== undefined) {
        draft.public.seatsById[id].label = label.trim();
      }
    },
  },

  addSeats: {
    validate: command("addSeats", {
      count: integer({ min: 1, max: MAX_SEATS }),
    }),
    allowed: storyteller,
    apply({ draft, command: { count } }) {
      addEmptySeats(draft, count);
    },
  },

  setSeatCount: {
    validate: command("setSeatCount", {
      count: integer({ min: 0, max: MAX_SEATS }),
    }),
    allowed: storyteller,
    apply({ draft, command: { count } }) {
      const { seats } = draft.public;
      if (count >= seats.length) {
        addEmptySeats(draft, count - seats.length);
        return;
      }
      if (draft.public.nomination) reject("can't remove seats during a vote");
      const doomed = seats.slice(count);
      if (doomed.some((id) => !isEmptySeat(draft, id))) {
        reject("can't remove an occupied seat or one with grimoire data");
      }
      for (const id of doomed) deleteSeat(draft, id);
    },
  },

  removeSeat: {
    validate: command("removeSeat", {
      seat: validId,
      unseat: optional(boolean),
    }),
    allowed: storyteller,
    apply({ draft, command: { seat, unseat } }) {
      requireSeat(draft, seat);
      if (draft.public.nomination) reject("can't remove seats during a vote");
      if (draft.public.seatsById[seat].occupant && unseat !== true) {
        reject("the seat is occupied: unseat its player to remove it");
      }
      deleteSeat(draft, seat);
    },
  },

  // the quick "- seat": no confirmation needed, as nothing is lost
  removeEmptySeat: {
    validate: command("removeEmptySeat", {}),
    allowed: storyteller,
    apply({ draft }) {
      if (draft.public.nomination) reject("can't remove seats during a vote");
      const empty = draft.public.seats.filter((id) => isEmptySeat(draft, id));
      if (!empty.length) reject("there is no empty seat to remove");
      deleteSeat(draft, empty[empty.length - 1]);
    },
  },

  // a storyteller note for a seat no member has claimed (e.g. in-person games)
  setSeatLabel: {
    validate: command("setSeatLabel", { seat: validId, label: validName }),
    allowed: storyteller,
    apply({ draft, command: { seat, label } }) {
      requireSeat(draft, seat);
      draft.public.seatsById[seat].label = label.trim();
    },
  },

  // players choose their own seat (or leave it with seat: null)
  claimSeat: {
    validate: command("claimSeat", { seat: nullable(validId) }),
    allowed: (state, actor) => memberOf(state, actor)?.kind === "player",
    apply({ draft, actor, command: { seat } }) {
      const me = actorId(actor);
      if (seat === null) return vacate(draft, me);
      requireSeat(draft, seat);
      const occupant = draft.public.seatsById[seat].occupant;
      if (occupant && occupant !== me) reject("seat is taken");
      if (occupant === me) return;
      vacate(draft, me);
      draft.public.seatsById[seat].occupant = me;
      // an occupied seat shows its occupant's pronouns (#307): the note
      // for whoever sat there before goes
      draft.public.seatsById[seat].pronouns = "";
    },
  },

  setDead: {
    validate: command("setDead", { seat: validId, isDead: boolean }),
    allowed: storyteller,
    apply({ draft, command: { seat, isDead } }) {
      requireSeat(draft, seat);
      draft.public.seatsById[seat].isDead = isDead;
    },
  },

  raiseHand: {
    validate: command("raiseHand", { seat: validId, raised: boolean }),
    allowed: (state, actor, { seat }) =>
      isStoryteller(state, actor) || occupies(state, actor, seat),
    // While a nomination is open a seat's hand is its vote (#291): up votes
    // (keeping a two-vote seat's 2), down votes 0, by the rules of `vote`.
    // The ballot is the only record, so `handRaised` stays down and a secret
    // vote isn't leaked through the public seat; clients show the hand from
    // the ballots they can see. Otherwise a hand is just a public signal.
    apply({ draft, actor, command: { seat, raised } }) {
      requireSeat(draft, seat);
      if (draft.public.nomination) {
        const current = draft.ballots.votes[seat];
        castVote(draft, actor, seat, raised ? (current === 2 ? 2 : 1) : 0);
        return;
      }
      draft.public.seatsById[seat].handRaised = raised;
    },
  },

  moveSeat: {
    validate: command("moveSeat", { seat: validId, toIndex: seatIndex }),
    allowed: storyteller,
    apply({ draft, command: { seat, toIndex } }) {
      requireSeat(draft, seat);
      noReorderDuringVote(draft.public.nomination);
      const { seats } = draft.public;
      if (toIndex >= seats.length) reject("no such position");
      seats.splice(seats.indexOf(seat), 1);
      seats.splice(toIndex, 0, seat);
    },
  },

  swapSeats: {
    validate: command("swapSeats", { a: validId, b: validId }),
    allowed: storyteller,
    apply({ draft, command: { a, b } }) {
      requireSeat(draft, a);
      requireSeat(draft, b);
      noReorderDuringVote(draft.public.nomination);
      const { seats } = draft.public;
      const i = seats.indexOf(a);
      const j = seats.indexOf(b);
      seats[i] = b;
      seats[j] = a;
    },
  },

  randomizeSeats: {
    validate: command("randomizeSeats", {
      order: array(validId, { max: MAX_SEATS }),
    }),
    allowed: storyteller,
    apply({ draft, command: { order } }) {
      noReorderDuringVote(draft.public.nomination);
      const { seats } = draft.public;
      const isPermutation =
        order.length === seats.length &&
        new Set(order).size === seats.length &&
        order.every((id) => seats.includes(id));
      if (!isPermutation) reject("order must contain every seat exactly once");
      draft.public.seats = [...order];
    },
  },

  clearSeats: {
    validate: command("clearSeats", {}),
    allowed: storyteller,
    apply({ draft, effects }) {
      // the host's vote clock stops with the nomination (#162)
      if (draft.public.nomination) {
        effects.push({ type: "voteClock", action: "cancel" });
      }
      draft.public.seats = [];
      draft.public.seatsById = {};
      draft.public.markedSeat = null;
      draft.public.nomination = null;
      draft.ballots = { votes: {} };
      draft.grimoire.roles = {};
      draft.grimoire.reminders = {};
      draft.grimoire.nightProgress = {};
      draft.grimoire.bluffs = [null, null, null];
      draft.grimoire.voteHistory = [];
      draft.told = {};
      // players' guesses about seats that no longer exist
      for (const notebook of Object.values(draft.notebooks)) {
        notebook.roles = {};
        notebook.reminders = {};
        if (notebook.alignments) notebook.alignments = {};
      }
    },
  },

  // a storyteller note for an empty seat (#307), like its label: an occupied
  // seat shows its occupant's account pronouns, which nobody in the game
  // sets (seatPronouns)
  setPronouns: {
    validate: command("setPronouns", { seat: validId, pronouns: validName }),
    allowed: storyteller,
    apply({ draft, command: { seat, pronouns } }) {
      requireSeat(draft, seat);
      if (draft.public.seatsById[seat].occupant !== null) {
        reject("pronouns come from the player's account");
      }
      draft.public.seatsById[seat].pronouns = pronouns.trim();
    },
  },

  setGhostVoteUsed: {
    validate: command("setGhostVoteUsed", { seat: validId, used: boolean }),
    allowed: storyteller,
    apply({ draft, command: { seat, used } }) {
      requireSeat(draft, seat);
      // a Banshee killed by the Demon never spends one (#351)
      if (used && ghostVoteExempt(draft, seat)) {
        reject("this seat never spends its ghost vote");
      }
      draft.public.seatsById[seat].ghostVoteUsed = used;
    },
  },

  restoreGhostVotes: {
    validate: command("restoreGhostVotes", { announce: boolean }),
    allowed: storyteller,
    apply({ draft, command: { announce } }) {
      for (const seat of draft.public.seats) {
        const s = draft.public.seatsById[seat];
        if (s.isDead) s.ghostVoteUsed = false;
      }
      if (announce) {
        draft.public.ghostVotesRestored = { version: draft.version + 1 };
      }
    },
  },

  setTwoVotes: {
    validate: command("setTwoVotes", { seat: validId, hasTwoVotes: boolean }),
    allowed: storyteller,
    apply({ draft, command: { seat, hasTwoVotes } }) {
      requireSeat(draft, seat);
      draft.public.seatsById[seat].hasTwoVotes = hasTwoVotes;
      if (!hasTwoVotes) dropSecondVote(draft, seat);
    },
  },

  // The storyteller gives the one Ug hat to a seat (#359), which passes it
  // from whoever wore it, or takes it off with `seat: null`. The wearer votes
  // twice (`seatVoteWeight`); the previous wearer keeps a second vote only
  // if they have one for another reason. Giving it turns Voting Twice on, so
  // the storyteller's two-vote tools are at hand.
  setUgHat: {
    validate: command("setUgHat", { seat: nullable(validId) }),
    allowed: storyteller,
    apply({ draft, command: { seat } }) {
      if (seat !== null) {
        requireSeat(draft, seat);
        if (!draft.public.npcs.includes(GOD_OF_UG)) {
          reject("the God of Ug isn't in play");
        }
        draft.public.settings.twoVotesEnabled = true;
      }
      const previous = draft.public.ugHat;
      draft.public.ugHat = seat;
      if (previous !== null && previous !== seat) {
        dropSecondVote(draft, previous);
      }
    },
  },

  markSeat: {
    validate: command("markSeat", { seat: nullable(validId) }),
    allowed: storyteller,
    apply({ draft, command: { seat } }) {
      if (seat !== null) requireSeat(draft, seat);
      draft.public.markedSeat = seat;
    },
  },

  unseat: {
    validate: command("unseat", { seat: validId }),
    allowed: storyteller,
    apply({ draft, command: { seat } }) {
      requireSeat(draft, seat);
      emptySeat(draft, seat);
    },
  },

  lowerHands: {
    validate: command("lowerHands", {}),
    allowed: storyteller,
    apply({ draft }) {
      for (const seat of Object.values(draft.public.seatsById)) {
        seat.handRaised = false;
      }
      // the storytellers' own too (#277)
      draft.public.storytellerHands = [];
    },
  },
};
