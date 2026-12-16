import {
  actorId,
  reject,
  requireSeat,
  storyteller,
  vacate,
  type Slice,
} from "../core.ts";
import { isStoryteller, memberOf, newSeat, occupies } from "../state.ts";
import type { SeatId } from "../types.ts";

export const MAX_SEATS = 20;

export type SeatCommand =
  | { type: "addSeat"; name: string }
  | { type: "removeSeat"; seat: SeatId }
  | { type: "renameSeat"; seat: SeatId; name: string }
  | { type: "claimSeat"; seat: SeatId | null }
  | { type: "setDead"; seat: SeatId; isDead: boolean }
  | { type: "raiseHand"; seat: SeatId; raised: boolean };

export const seatSlice: Slice<SeatCommand> = {
  addSeat: {
    allowed: storyteller,
    apply({ draft, command: { name } }) {
      if (draft.public.seats.length >= MAX_SEATS) reject("too many seats");
      const id = `s${draft.nextId++}`;
      draft.public.seats.push(id);
      draft.public.seatsById[id] = newSeat(id, name);
    },
  },

  removeSeat: {
    allowed: storyteller,
    apply({ draft, command: { seat } }) {
      requireSeat(draft, seat);
      if (draft.public.nomination) reject("can't remove seats during a vote");
      draft.public.seats = draft.public.seats.filter((id) => id !== seat);
      delete draft.public.seatsById[seat];
      delete draft.grimoire.roles[seat];
      delete draft.grimoire.reminders[seat];
      delete draft.grimoire.nightProgress[seat];
      if (draft.public.markedSeat === seat) draft.public.markedSeat = null;
    },
  },

  renameSeat: {
    allowed: (state, actor, { seat }) =>
      isStoryteller(state, actor) ||
      (state.public.settings.allowSelfNaming && occupies(state, actor, seat)),
    apply({ draft, command: { seat, name } }) {
      requireSeat(draft, seat);
      draft.public.seatsById[seat].name = name.trim().slice(0, 40);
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
};
