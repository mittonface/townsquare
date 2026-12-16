import { reject, requireSeat, storyteller, type Slice } from "../core.ts";
import { isTraveller } from "../scripts.ts";
import type {
  Alignment,
  GameState,
  Reminder,
  RoleId,
  SeatId,
} from "../types.ts";

/** Gives a seat a role (or none) and keeps its public Traveller role in step. */
function setRole(draft: GameState, seat: SeatId, roleId: RoleId | null) {
  if (roleId === null) delete draft.grimoire.roles[seat];
  else draft.grimoire.roles[seat] = { roleId, alignment: 0 };
  // Travellers are public
  draft.public.seatsById[seat].travellerRole = isTraveller(
    draft.public.script,
    roleId,
  )
    ? roleId
    : null;
}

/** The storyteller's grimoire: characters and reminders. */
export type GrimoireCommand =
  | { type: "assignRole"; seat: SeatId; roleId: RoleId | null }
  | { type: "addReminder"; seat: SeatId; reminder: Reminder }
  | { type: "removeReminder"; seat: SeatId; index: number }
  | { type: "setAlignment"; seat: SeatId; alignment: Alignment }
  | { type: "setBluff"; index: 0 | 1 | 2; roleId: RoleId | null }
  | {
      type: "setNightResponded";
      seat: SeatId;
      roleId: RoleId;
      responded: boolean;
    }
  | { type: "clearRoles" }
  // the host picks random or mock assignments and passes them in
  | { type: "assignRoles"; roles: Record<SeatId, RoleId> };

export const grimoireSlice: Slice<GrimoireCommand> = {
  assignRole: {
    allowed: storyteller,
    apply({ draft, command: { seat, roleId } }) {
      requireSeat(draft, seat);
      setRole(draft, seat, roleId);
    },
  },

  addReminder: {
    allowed: storyteller,
    apply({ draft, command: { seat, reminder } }) {
      requireSeat(draft, seat);
      (draft.grimoire.reminders[seat] ??= []).push(reminder);
    },
  },

  removeReminder: {
    allowed: storyteller,
    apply({ draft, command: { seat, index } }) {
      requireSeat(draft, seat);
      const reminders = draft.grimoire.reminders[seat] ?? [];
      if (!(index >= 0 && index < reminders.length)) {
        reject("no such reminder");
      }
      reminders.splice(index, 1);
    },
  },

  setAlignment: {
    allowed: storyteller,
    apply({ draft, command: { seat, alignment } }) {
      requireSeat(draft, seat);
      if (![0, 1, 2].includes(alignment)) reject("no such alignment");
      const entry = draft.grimoire.roles[seat];
      if (!entry) reject("that seat has no role");
      entry.alignment = alignment;
    },
  },

  setBluff: {
    allowed: storyteller,
    apply({ draft, command: { index, roleId } }) {
      if (![0, 1, 2].includes(index)) reject("no such bluff");
      draft.grimoire.bluffs[index] = roleId;
    },
  },

  setNightResponded: {
    allowed: storyteller,
    apply({ draft, command: { seat, roleId, responded } }) {
      requireSeat(draft, seat);
      (draft.grimoire.nightProgress[seat] ??= {})[roleId] = responded;
    },
  },

  // Mirrors the storyteller branch of clearRoles in store/modules/players.js.
  clearRoles: {
    allowed: storyteller,
    apply({ draft }) {
      draft.grimoire.roles = {};
      draft.grimoire.reminders = {};
      draft.grimoire.bluffs = [null, null, null];
      draft.grimoire.nightProgress = {};
      for (const seat of Object.values(draft.public.seatsById)) {
        seat.travellerRole = null;
        seat.isDead = false;
        seat.ghostVoteUsed = false;
        seat.hasTwoVotes = false;
        seat.handRaised = false;
      }
    },
  },

  assignRoles: {
    allowed: storyteller,
    apply({ draft, command: { roles } }) {
      const entries = Object.entries(roles);
      for (const [seat, roleId] of entries) {
        requireSeat(draft, seat);
        if (typeof roleId !== "string" || !roleId) reject("invalid role");
      }
      for (const [seat, roleId] of entries) {
        setRole(draft, seat, roleId);
      }
    },
  },
};
