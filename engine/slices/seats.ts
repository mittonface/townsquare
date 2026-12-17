import {
  actorId,
  command,
  MAX_NAME,
  MAX_SEATS,
  reject,
  requireSeat,
  seatIndex,
  storyteller,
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
  | { type: "setTwoVotes"; seat: SeatId; hasTwoVotes: boolean }
  | { type: "markSeat"; seat: SeatId | null }
  // the member stays; only the seat is freed
  | { type: "unseat"; seat: SeatId }
  | { type: "lowerHands" };

const noReorderDuringVote = (nomination: unknown) => {
  if (nomination) reject("can't reorder seats during a vote");
};

type Draft = GameState;

function requireCount(count: number, min = 1) {
  if (!Number.isInteger(count) || count < min) reject("invalid seat count");
}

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

/** A seat that lost its second vote keeps one: a ballot of 2 becomes 1. */
export function dropSecondVote(draft: Draft, seat: SeatId) {
  if (draft.ballots.votes[seat] === 2) draft.ballots.votes[seat] = 1;
}

const cleanLabel = (label: string) => label.trim().slice(0, MAX_NAME);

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
        draft.public.seatsById[id].label = cleanLabel(label);
      }
    },
  },

  addSeats: {
    validate: command("addSeats", {
      count: integer({ min: 1, max: MAX_SEATS }),
    }),
    allowed: storyteller,
    apply({ draft, command: { count } }) {
      requireCount(count);
      addEmptySeats(draft, count);
    },
  },

  setSeatCount: {
    validate: command("setSeatCount", {
      count: integer({ min: 0, max: MAX_SEATS }),
    }),
    allowed: storyteller,
    apply({ draft, command: { count } }) {
      requireCount(count, 0);
      if (count > MAX_SEATS) reject("too many seats");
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
      draft.public.seatsById[seat].label = cleanLabel(label);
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
      vacate(draft, me);
      draft.public.seatsById[seat].occupant = me;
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
    apply({ draft, command: { seat, raised } }) {
      requireSeat(draft, seat);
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
      if (
        !Number.isInteger(toIndex) ||
        toIndex < 0 ||
        toIndex >= seats.length
      ) {
        reject("no such position");
      }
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
        Array.isArray(order) &&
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

  setPronouns: {
    validate: command("setPronouns", { seat: validId, pronouns: validName }),
    allowed: (state, actor, { seat }) =>
      isStoryteller(state, actor) || occupies(state, actor, seat),
    apply({ draft, command: { seat, pronouns } }) {
      requireSeat(draft, seat);
      draft.public.seatsById[seat].pronouns = pronouns
        .trim()
        .slice(0, MAX_NAME);
    },
  },

  setGhostVoteUsed: {
    validate: command("setGhostVoteUsed", { seat: validId, used: boolean }),
    allowed: storyteller,
    apply({ draft, command: { seat, used } }) {
      requireSeat(draft, seat);
      draft.public.seatsById[seat].ghostVoteUsed = used;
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
      draft.public.seatsById[seat].occupant = null;
    },
  },

  lowerHands: {
    validate: command("lowerHands", {}),
    allowed: storyteller,
    apply({ draft }) {
      for (const seat of Object.values(draft.public.seatsById)) {
        seat.handRaised = false;
      }
    },
  },
};
