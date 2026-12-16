import {
  alignment,
  command,
  MAX_REMINDERS,
  MAX_SEATS,
  MAX_TEXT,
  reject,
  requireSeat,
  storyteller,
  validId,
  type Slice,
} from "../core.ts";
import { isTraveller } from "../scripts.ts";
import {
  boolean,
  integer,
  literal,
  nullable,
  object,
  optional,
  record,
  string,
} from "../validate.ts";
import type {
  Alignment,
  GameState,
  Reminder,
  RoleId,
  SeatId,
} from "../types.ts";

/** Gives a seat a role (or none) and keeps its public Traveller role in step. */
function setRole(
  draft: GameState,
  seat: SeatId,
  roleId: RoleId | null,
  alignment: Alignment = 0,
) {
  if (roleId === null) delete draft.grimoire.roles[seat];
  else draft.grimoire.roles[seat] = { roleId, alignment };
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
  // alignment defaults to 0 (the role's own); it needs a role
  | {
      type: "assignRole";
      seat: SeatId;
      roleId: RoleId | null;
      alignment?: Alignment;
    }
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
  | { type: "assignRoles"; roles: Record<SeatId, RoleId> }
  | { type: "clearVoteHistory" };

/** A reminder token (also used by notebooks). */
export const reminder = object({
  roleId: validId,
  text: string({ max: MAX_TEXT }),
});

export const grimoireSlice: Slice<GrimoireCommand> = {
  assignRole: {
    validate: command("assignRole", {
      seat: validId,
      roleId: nullable(validId),
      alignment: optional(alignment),
    }),
    allowed: storyteller,
    apply({ draft, command: { seat, roleId, alignment } }) {
      requireSeat(draft, seat);
      if (roleId === null && alignment !== undefined) {
        reject("an alignment needs a role");
      }
      setRole(draft, seat, roleId, alignment);
    },
  },

  addReminder: {
    validate: command("addReminder", { seat: validId, reminder }),
    allowed: storyteller,
    apply({ draft, command: { seat, reminder } }) {
      requireSeat(draft, seat);
      const reminders = (draft.grimoire.reminders[seat] ??= []);
      if (reminders.length >= MAX_REMINDERS) reject("too many reminders");
      reminders.push(reminder);
    },
  },

  removeReminder: {
    validate: command("removeReminder", {
      seat: validId,
      index: integer({ min: 0, max: MAX_REMINDERS - 1 }),
    }),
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
    validate: command("setAlignment", { seat: validId, alignment }),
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
    validate: command("setBluff", {
      index: literal(0, 1, 2),
      roleId: nullable(validId),
    }),
    allowed: storyteller,
    apply({ draft, command: { index, roleId } }) {
      if (![0, 1, 2].includes(index)) reject("no such bluff");
      draft.grimoire.bluffs[index] = roleId;
    },
  },

  setNightResponded: {
    validate: command("setNightResponded", {
      seat: validId,
      roleId: validId,
      responded: boolean,
    }),
    allowed: storyteller,
    apply({ draft, command: { seat, roleId, responded } }) {
      requireSeat(draft, seat);
      (draft.grimoire.nightProgress[seat] ??= {})[roleId] = responded;
    },
  },

  // Mirrors the storyteller branch of clearRoles in store/modules/players.js.
  clearRoles: {
    validate: command("clearRoles", {}),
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
    validate: command("assignRoles", {
      roles: record(validId, validId, { maxKeys: MAX_SEATS }),
    }),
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

  clearVoteHistory: {
    validate: command("clearVoteHistory", {}),
    allowed: storyteller,
    apply({ draft }) {
      draft.grimoire.voteHistory = [];
    },
  },
};
