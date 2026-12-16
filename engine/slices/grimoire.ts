import { reject, requireSeat, storyteller, type Slice } from "../core.ts";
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
      // TODO(engine step 1, item 3): with reference data in the engine,
      // Travellers also update the public `travellerRole`.
      if (roleId === null) delete draft.grimoire.roles[seat];
      else draft.grimoire.roles[seat] = { roleId, alignment: 0 };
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
