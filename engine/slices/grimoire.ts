import { reject, requireSeat, storyteller, type Slice } from "../core.ts";
import { isTraveller } from "../scripts.ts";
import type { Reminder, RoleId, SeatId } from "../types.ts";

/** The storyteller's grimoire: characters and reminders. */
export type GrimoireCommand =
  | { type: "assignRole"; seat: SeatId; roleId: RoleId | null }
  | { type: "addReminder"; seat: SeatId; reminder: Reminder }
  | { type: "removeReminder"; seat: SeatId; index: number };

export const grimoireSlice: Slice<GrimoireCommand> = {
  assignRole: {
    allowed: storyteller,
    apply({ draft, command: { seat, roleId } }) {
      requireSeat(draft, seat);
      if (roleId === null) delete draft.grimoire.roles[seat];
      else draft.grimoire.roles[seat] = { roleId, alignment: 0 };
      // Travellers are public
      draft.public.seatsById[seat].travellerRole = isTraveller(
        draft.public.script,
        roleId,
      )
        ? roleId
        : null;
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
};
