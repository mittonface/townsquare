/**
 * Helpers for the town square (TownSquare, Player, RoleModal, ReminderModal):
 * what a viewer sees on each seat, the player's own notebook, and which
 * reminders the reminder modal offers. Pure: they never change anything.
 */
import { otherTravellers } from "../../engine/scripts.ts";
import type {
  Alignment,
  GameView,
  Notebook,
  Reminder,
  RoleDefinition,
  RoleId,
  SeatId,
  Team,
} from "../../engine/index.ts";
import {
  isStoryteller,
  npcsInPlay,
  roleById,
  scriptRoles,
  seatName,
  seatRole,
} from "./helpers.ts";

/** Shown instead of a name on a seat with no occupant and no label. */
export const EMPTY_SEAT_NAME = "Empty seat";

/** A seat's name on screen: `seatName`, or a neutral placeholder. */
export const seatDisplayName = (view: GameView, seat: SeatId): string =>
  seatName(view, seat) || EMPTY_SEAT_NAME;

/** The plaintext notebook: a player's own grimoire of guesses. */
export type PlainNotebook = Exclude<Notebook, { encrypted: string }>;

export const emptyNotebook = (): PlainNotebook => ({
  roles: {},
  reminders: {},
  notes: "",
});

/**
 * The viewer's own notebook, or an empty one if they have none yet. Null
 * when it can't be read here (encrypted) or the viewer isn't a player.
 */
export function myNotebook(view: GameView): PlainNotebook | null {
  if (view.me?.kind !== "player") return null;
  const notebook = view.notebook;
  if (!notebook) return emptyNotebook();
  return "encrypted" in notebook ? null : notebook;
}

/** A copy of `notebook` with `seat`'s character set (or cleared with null). */
export function notebookWithRole(
  notebook: PlainNotebook,
  seat: SeatId,
  roleId: RoleId | null,
): PlainNotebook {
  const roles = { ...notebook.roles };
  if (roleId) roles[seat] = roleId;
  else delete roles[seat];
  return { ...notebook, roles };
}

/** A copy of `notebook` with a reminder added to `seat`. */
export function notebookWithReminder(
  notebook: PlainNotebook,
  seat: SeatId,
  reminder: Reminder,
): PlainNotebook {
  return {
    ...notebook,
    reminders: {
      ...notebook.reminders,
      [seat]: [...(notebook.reminders[seat] ?? []), reminder],
    },
  };
}

/** A copy of `notebook` without `seat`'s reminder at `index`. */
export function notebookWithoutReminder(
  notebook: PlainNotebook,
  seat: SeatId,
  index: number,
): PlainNotebook {
  const reminders = (notebook.reminders[seat] ?? []).filter(
    (_, i) => i !== index,
  );
  return {
    ...notebook,
    reminders: { ...notebook.reminders, [seat]: reminders },
  };
}

export interface SeatToken {
  role: RoleDefinition | null;
  alignment: Alignment;
  /** True when the role is the player's own guess, from their notebook. */
  fromNotebook: boolean;
}

/**
 * The character token to show on a seat. What the engine lets this viewer
 * see (`seatRole`) comes first; failing that, a player sees their own
 * notebook's guess. Notebook guesses have no alignment yet (gap #13).
 */
export function seatToken(view: GameView, seat: SeatId): SeatToken {
  const known = seatRole(view, seat);
  if (known) return { ...known, fromNotebook: false };
  const guess = roleById(view, myNotebook(view)?.roles[seat]);
  return { role: guess ?? null, alignment: 0, fromNotebook: !!guess };
}

/**
 * The reminders on a seat: the grimoire's for those who can see it, else the
 * player's own notebook.
 */
export function seatReminders(view: GameView, seat: SeatId): Reminder[] {
  if (view.grimoire) return view.grimoire.reminders[seat] ?? [];
  return myNotebook(view)?.reminders[seat] ?? [];
}

/** The storyteller's demon bluffs (null for an empty slot); none for players. */
export function grimoireBluffs(
  view: GameView,
): (RoleDefinition | null)[] | null {
  if (!view.grimoire) return null;
  return view.grimoire.bluffs.map((id) => roleById(view, id) ?? null);
}

/** Can the viewer pick this seat's character? Not one the engine shows them. */
export function canChooseSeatRole(view: GameView, seat: SeatId): boolean {
  if (isStoryteller(view)) return true;
  return myNotebook(view) !== null && seatRole(view, seat) === null;
}

/** The alignment the role modal's Regular/Good/Evil toggle gives `team`. */
export function alignmentFor(
  choice: "Regular" | "Good" | "Evil",
  team: Team | undefined,
): Alignment {
  if (choice === "Evil") {
    if (team === "traveller") return 2;
    if (team !== "minion" && team !== "demon") return 1;
  }
  if (
    choice === "Good" &&
    (team === "traveller" || team === "minion" || team === "demon")
  ) {
    return 1;
  }
  return 0;
}

/** The next alignment for the "Change Alignment" menu item. */
export function nextAlignment(
  alignment: Alignment,
  team: Team | undefined,
): Alignment {
  const next = alignment + 1;
  return (team !== "traveller" && next > 1) || next > 2
    ? 0
    : (next as Alignment);
}

/** The generic reminders at the end of the reminder modal. */
export const GENERIC_REMINDER_OPTIONS: Reminder[] = [
  { roleId: "good", text: "Good" },
  { roleId: "evil", text: "Evil" },
  { roleId: "custom", text: "Custom Note" },
];

/**
 * The reminders the reminder modal offers, in the old order: those of
 * script characters in play (on a seat or a bluff), every script
 * character's global reminders, the Fabled/Loric in play, off-script
 * Travellers in play, then Good, Evil and a custom note. "In play" is what
 * this viewer sees, notebook guesses included; `extraRoleIds` adds more
 * (a player's own bluff notes).
 */
export function availableReminders(
  view: GameView,
  extraRoleIds: (RoleId | null | undefined)[] = [],
): Reminder[] {
  const inPlay = new Set<RoleId>();
  for (const seat of view.public.seats) {
    const role = seatToken(view, seat).role;
    if (role) inPlay.add(role.id);
  }
  for (const id of [...(view.grimoire?.bluffs ?? []), ...extraRoleIds]) {
    if (id) inPlay.add(id);
  }

  const reminders: Reminder[] = [];
  const add = (role: RoleDefinition, texts: string[] | undefined) => {
    for (const text of texts ?? []) {
      if (!reminders.some((r) => r.roleId === role.id && r.text === text)) {
        reminders.push({ roleId: role.id, text });
      }
    }
  };
  for (const role of scriptRoles(view)) {
    if (inPlay.has(role.id)) add(role, role.reminders);
    add(role, role.remindersGlobal);
  }
  for (const role of npcsInPlay(view)) add(role, role.reminders);
  for (const role of otherTravellers(view.public.script)) {
    if (inPlay.has(role.id)) add(role, role.reminders);
  }
  return [...reminders, ...GENERIC_REMINDER_OPTIONS];
}
