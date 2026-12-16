import {
  actorId,
  reject,
  requireSeat,
  storyteller,
  vacate,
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

export const MAX_SEATS = 20;

export type SeatCommand =
  | { type: "addSeat" } // an empty, unnamed seat
  | { type: "addSeats"; count: number }
  // grow or shrink to `count` seats, removing only empty seats from the end
  | { type: "setSeatCount"; count: number }
  | { type: "removeSeat"; seat: SeatId }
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
  | { type: "markSeat"; seat: SeatId | null };

const noReorderDuringVote = (nomination: unknown) => {
  if (nomination) reject("can't reorder seats during a vote");
};

type Draft = GameState;

function requireCount(count: number, min = 1) {
  if (!Number.isInteger(count) || count < min) reject("invalid seat count");
}

function addEmptySeats(draft: Draft, count: number) {
  if (draft.public.seats.length + count > MAX_SEATS) reject("too many seats");
  for (let i = 0; i < count; i++) {
    const id = `s${draft.nextId++}`;
    draft.public.seats.push(id);
    draft.public.seatsById[id] = newSeat(id);
  }
}

/** No occupant and nothing the storyteller has recorded against it. */
function isEmptySeat(state: GameState, id: SeatId): boolean {
  return (
    seatExists(state, id) &&
    !state.public.seatsById[id].occupant &&
    !state.public.seatsById[id].travellerRole &&
    !(id in state.grimoire.roles) &&
    !(state.grimoire.reminders[id]?.length > 0) &&
    !(id in state.grimoire.nightProgress)
  );
}

function deleteSeat(draft: Draft, seat: SeatId) {
  draft.public.seats = draft.public.seats.filter((id) => id !== seat);
  delete draft.public.seatsById[seat];
  delete draft.grimoire.roles[seat];
  delete draft.grimoire.reminders[seat];
  delete draft.grimoire.nightProgress[seat];
  if (draft.public.markedSeat === seat) draft.public.markedSeat = null;
}

export const seatSlice: Slice<SeatCommand> = {
  addSeat: {
    allowed: storyteller,
    apply({ draft }) {
      addEmptySeats(draft, 1);
    },
  },

  addSeats: {
    allowed: storyteller,
    apply({ draft, command: { count } }) {
      requireCount(count);
      addEmptySeats(draft, count);
    },
  },

  setSeatCount: {
    allowed: storyteller,
    apply({ draft, command: { count } }) {
      requireCount(count, 0);
      if (count > MAX_SEATS) reject("too many seats");
      const { seats } = draft.public;
      if (count >= seats.length) {
        return addEmptySeats(draft, count - seats.length);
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
    allowed: storyteller,
    apply({ draft, command: { seat } }) {
      requireSeat(draft, seat);
      if (draft.public.nomination) reject("can't remove seats during a vote");
      deleteSeat(draft, seat);
    },
  },

  // a storyteller note for a seat no member has claimed (e.g. in-person games)
  setSeatLabel: {
    allowed: storyteller,
    apply({ draft, command: { seat, label } }) {
      requireSeat(draft, seat);
      draft.public.seatsById[seat].label = label.trim().slice(0, 40);
    },
  },

  // players choose their own seat (or leave it with seat: null)
  claimSeat: {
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
    allowed: storyteller,
    apply({ draft, command: { seat, isDead } }) {
      requireSeat(draft, seat);
      draft.public.seatsById[seat].isDead = isDead;
    },
  },

  raiseHand: {
    allowed: (state, actor, { seat }) =>
      isStoryteller(state, actor) || occupies(state, actor, seat),
    apply({ draft, command: { seat, raised } }) {
      requireSeat(draft, seat);
      draft.public.seatsById[seat].handRaised = raised;
    },
  },

  moveSeat: {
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
    allowed: storyteller,
    apply({ draft }) {
      draft.public.seats = [];
      draft.public.seatsById = {};
      draft.public.markedSeat = null;
      draft.public.nomination = null;
      draft.ballots = { votes: {} };
      draft.grimoire.roles = {};
      draft.grimoire.reminders = {};
      draft.grimoire.nightProgress = {};
      draft.grimoire.voteHistory = [];
      draft.told = {};
    },
  },

  setPronouns: {
    allowed: (state, actor, { seat }) =>
      isStoryteller(state, actor) || occupies(state, actor, seat),
    apply({ draft, command: { seat, pronouns } }) {
      requireSeat(draft, seat);
      draft.public.seatsById[seat].pronouns = pronouns.trim().slice(0, 40);
    },
  },

  setGhostVoteUsed: {
    allowed: storyteller,
    apply({ draft, command: { seat, used } }) {
      requireSeat(draft, seat);
      draft.public.seatsById[seat].ghostVoteUsed = used;
    },
  },

  setTwoVotes: {
    allowed: storyteller,
    apply({ draft, command: { seat, hasTwoVotes } }) {
      requireSeat(draft, seat);
      draft.public.seatsById[seat].hasTwoVotes = hasTwoVotes;
    },
  },

  markSeat: {
    allowed: storyteller,
    apply({ draft, command: { seat } }) {
      if (seat !== null) requireSeat(draft, seat);
      draft.public.markedSeat = seat;
    },
  },
};
