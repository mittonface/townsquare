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
import { seatCharacterRule } from "./characterRules.ts";
import {
  isStoryteller,
  npcsInPlay,
  roleById,
  scriptRoles,
  seatName,
  seatRole,
} from "./helpers.ts";
import { canStartBoomdandyVote } from "./picks.ts";
import { canStartRoshambo } from "./roshambo.ts";
import { ugHatTokenItem } from "./npcs.ts";
import { bansheeTokenItem } from "./banshee.ts";
import { canWake } from "./wakes.ts";

/** Shown instead of a name on a seat with no occupant and no label. */
export const EMPTY_SEAT_NAME = "Empty seat";

/** A seat's name on screen: `seatName`, or a neutral placeholder. */
export const seatDisplayName = (view: GameView, seat: SeatId): string =>
  seatName(view, seat) || EMPTY_SEAT_NAME;

/**
 * The seat the engine's `removeEmptySeat` would remove: the last one with no
 * occupant, no Traveller and, as far as this viewer can see, nothing in the
 * grimoire. Null if there is none.
 */
export function lastEmptySeat(view: GameView): SeatId | null {
  const { seats, seatsById } = view.public;
  const grimoire = view.grimoire;
  for (let i = seats.length - 1; i >= 0; i--) {
    const id = seats[i];
    const seat = seatsById[id];
    if (seat.occupant || seat.travellerRole) continue;
    if (
      grimoire &&
      (Object.hasOwn(grimoire.roles, id) ||
        grimoire.reminders[id]?.length ||
        Object.hasOwn(grimoire.nightProgress, id))
    ) {
      continue;
    }
    return id;
  }
  return null;
}

/** The plaintext notebook: a player's own grimoire of guesses. */
export type PlainNotebook = Notebook;

export const emptyNotebook = (): PlainNotebook => ({
  roles: {},
  reminders: {},
  notes: "",
});

/**
 * The viewer's own notebook, or an empty one if they have none yet. Null
 * if the viewer isn't a player.
 */
export function myNotebook(view: GameView): PlainNotebook | null {
  if (view.me?.kind !== "player") return null;
  const notebook = view.notebook;
  if (!notebook) return emptyNotebook();
  return notebook;
}

/**
 * A copy of `notebook` with `seat`'s character set (or cleared with null).
 * The alignment guess is kept only for a character, and only if it isn't
 * the character's own (0).
 */
export function notebookWithRole(
  notebook: PlainNotebook,
  seat: SeatId,
  roleId: RoleId | null,
  alignment: Alignment = 0,
): PlainNotebook {
  const roles = { ...notebook.roles };
  const alignments = { ...notebook.alignments };
  if (roleId) roles[seat] = roleId;
  else delete roles[seat];
  if (roleId && alignment) alignments[seat] = alignment;
  else delete alignments[seat];
  return { ...notebook, roles, alignments };
}

/** The most "other characters" a notebook keeps (the grimoire's bluff slots). */
export const NOTEBOOK_BLUFFS = 3;

/**
 * A copy of `notebook` with the "other character" in slot `index` set, or
 * cleared with null. A notebook keeps a plain list, so slots stay packed:
 * a character set past the end goes at the end, and a cleared one closes up.
 */
export function notebookWithBluff(
  notebook: PlainNotebook,
  index: number,
  roleId: RoleId | null,
): PlainNotebook {
  const bluffs = [...(notebook.bluffs ?? [])];
  if (roleId === null) bluffs.splice(index, 1);
  else if (index < bluffs.length) bluffs[index] = roleId;
  else bluffs.push(roleId);
  return { ...notebook, bluffs: bluffs.slice(0, NOTEBOOK_BLUFFS) };
}

/** The player's "other characters" from their notebook: three slots, null when empty. */
export function notebookBluffs(view: GameView): (RoleDefinition | null)[] {
  const ids = myNotebook(view)?.bluffs ?? [];
  return Array.from(
    { length: NOTEBOOK_BLUFFS },
    (_, i) => roleById(view, ids[i]) ?? null,
  );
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
 * notebook's guess, with the alignment they noted.
 */
export function seatToken(view: GameView, seat: SeatId): SeatToken {
  const known = seatRole(view, seat);
  if (known) return { ...known, fromNotebook: false };
  const guess = roleById(view, myNotebook(view)?.roles[seat]);
  const noted = myNotebook(view)?.alignments?.[seat] ?? 0;
  return {
    role: guess ?? null,
    alignment: guess ? noted : 0,
    fromNotebook: !!guess,
  };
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

/**
 * Can the viewer change this seat's alignment (the seat menu's and the token
 * menu's Change Alignment)? The storyteller, on a seat with a character in
 * the grimoire; a player, on their own notebook guess.
 */
export function canChangeSeatAlignment(view: GameView, seat: SeatId): boolean {
  if (isStoryteller(view)) return !!view.grimoire?.roles[seat];
  return seatToken(view, seat).fromNotebook;
}

/**
 * Can the viewer start a nomination from the token menu (#290)? Only the
 * storyteller (the engine's rule), in the day, with no nomination or pick
 * vote (#355) open.
 */
export function canStartNomination(view: GameView): boolean {
  return (
    isStoryteller(view) &&
    view.public.phase.time === "day" &&
    !view.public.nomination &&
    !view.public.pick
  );
}

/**
 * The characters who see the Grimoire (#353): the Spy (each night) and the
 * Widow (their first night). Their token menu offers Show Grimoire. The
 * engine's `showGrimoire` takes any occupied seat, for house rules.
 */
export const SEES_GRIMOIRE: readonly RoleId[] = ["spy", "widow"];

/**
 * Does this seat's token menu offer Show and Hide Grimoire (#353)? The
 * storyteller's, on an occupied seat whose character in the grimoire sees
 * it (SEES_GRIMOIRE). Both are always offered together: no view says
 * whether the Grimoire is being shown, so Hide is there either way.
 */
export function canShowGrimoire(view: GameView, seat: SeatId): boolean {
  if (!isStoryteller(view) || !view.public.seatsById[seat]?.occupant) {
    return false;
  }
  const roleId = view.grimoire?.roles[seat]?.roleId;
  return !!roleId && SEES_GRIMOIRE.includes(roleId);
}

/** What a seat's token menu (#290) offers this viewer. */
export interface TokenMenuItems {
  /** Change Character: the role modal. */
  character: boolean;
  /** Change Alignment: as the seat menu's. */
  alignment: boolean;
  /** Nominate Self: the storyteller, for an occupied seat. */
  nominateSelf: boolean;
  /** Show Grimoire and Hide Grimoire (#353): the Spy's and the Widow's. */
  showGrimoire: boolean;
  /** Start Boomdandy vote (#355): the storyteller, on the Boomdandy. */
  boomdandyVote: boolean;
  /** Start roshambo (#352): the storyteller, on the Psychopath's seat. */
  roshambo: boolean;
  /** Give the Ug hat (or pass it here), or take it off its wearer (#359). */
  ugHat: "give" | "remove" | null;
  /** The storyteller's switch for the character's rule (#349, CharacterRuleToggle). */
  characterRule: boolean;
  /** The Banshee killed by the Demon, or undo it (#351). */
  banshee: "kill" | "undo" | null;
  /** Wake this seat's player with on-screen night info (#389). */
  wake: boolean;
}

export function tokenMenuItems(view: GameView, seat: SeatId): TokenMenuItems {
  return {
    character: canChooseSeatRole(view, seat),
    alignment: canChangeSeatAlignment(view, seat),
    nominateSelf:
      canStartNomination(view) && !!view.public.seatsById[seat]?.occupant,
    showGrimoire: canShowGrimoire(view, seat),
    boomdandyVote: canStartBoomdandyVote(view, seat),
    roshambo: canStartRoshambo(view, seat),
    ugHat: ugHatTokenItem(view, seat),
    characterRule: seatCharacterRule(view, seat) !== null,
    banshee: bansheeTokenItem(view, seat),
    wake: canWake(view, seat),
  };
}

/** Does clicking this seat's token open a menu at all? */
export function hasTokenMenu(view: GameView, seat: SeatId): boolean {
  return Object.values(tokenMenuItems(view, seat)).some(Boolean);
}

/** One seat of a Grimoire shown to this player (#353). */
export interface ShownGrimoireSeat {
  id: SeatId;
  name: string;
  isDead: boolean;
  role: RoleDefinition | null;
  alignment: Alignment;
  reminders: Reminder[];
}

/**
 * The Grimoire a storyteller is showing this player (#353), seat by seat in
 * seating order (names and deaths as they are now, characters and reminders
 * as shown), with the Demon bluffs. Null when nothing is shown.
 */
export function shownGrimoire(view: GameView): {
  seats: ShownGrimoireSeat[];
  bluffs: (RoleDefinition | null)[];
} | null {
  const shown = view.shownGrimoire;
  if (!shown) return null;
  const seats = view.public.seats.map((id) => {
    const entry = Object.hasOwn(shown.roles, id) ? shown.roles[id] : null;
    return {
      id,
      name: seatDisplayName(view, id),
      isDead: view.public.seatsById[id].isDead,
      role: (entry && roleById(view, entry.roleId)) || null,
      alignment: entry?.alignment ?? 0,
      reminders: Object.hasOwn(shown.reminders, id) ? shown.reminders[id] : [],
    };
  });
  const bluffs = shown.bluffs.map((id) => roleById(view, id) ?? null);
  return { seats, bluffs };
}

/** What a click on a seat's token does (#290). */
export type TokenClick =
  | { type: "close" }
  | { type: "open"; seat: SeatId }
  | { type: "nominate"; nominator: SeatId; nominee: SeatId };

/**
 * A click on `clicked`'s token while `open`'s token menu is open (or none).
 * The same token closes its menu; with a menu open, the storyteller's click
 * on another token makes the first seat nominate the second (when a
 * nomination can start), and otherwise the click opens that token's menu
 * instead (or just closes the open one, if that token has no menu).
 */
export function tokenClick(
  view: GameView,
  open: SeatId | null,
  clicked: SeatId,
): TokenClick {
  if (open === clicked) return { type: "close" };
  if (open !== null && canStartNomination(view)) {
    return { type: "nominate", nominator: open, nominee: clicked };
  }
  return hasTokenMenu(view, clicked)
    ? { type: "open", seat: clicked }
    : { type: "close" };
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
