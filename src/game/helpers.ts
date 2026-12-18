/**
 * Pure helpers for components: questions about a GameView that more than one
 * component asks. They never change anything. See
 * docs/design/ui-engine-migration.md for which old store getter each replaces.
 */
import { roleOf } from "../../engine/scripts.ts";
import type {
  Alignment,
  Command,
  GameView,
  MemberId,
  Reminder,
  RoleDefinition,
  RoleId,
  SeatId,
  Team,
} from "../../engine/index.ts";
import counts from "../counts.json";

/** A character by id: official, or a custom role from the script in play. */
export const roleById = (
  view: GameView,
  id: RoleId | null | undefined,
): RoleDefinition | undefined =>
  id ? roleOf(view.public.script, id) : undefined;

/** The characters on the script, in script order (no Fabled/Loric). Replaces `state.roles`. */
export const scriptRoles = (view: GameView): RoleDefinition[] =>
  view.public.script.roles
    .map((id) => roleById(view, id))
    .filter((r): r is RoleDefinition => r !== undefined);

/** The Fabled and Loric in play. Replaces `state.npcs`. */
export const npcsInPlay = (view: GameView): RoleDefinition[] =>
  view.public.npcs
    .map((id) => roleById(view, id))
    .filter((r): r is RoleDefinition => r !== undefined);

export const isStoryteller = (view: GameView): boolean =>
  view.me?.kind === "storyteller";

/** The seat the viewer sits in, or null (storytellers, spectators, unseated players). */
export const mySeat = (view: GameView): SeatId | null =>
  (view.me &&
    view.public.seats.find(
      (id) => view.public.seatsById[id].occupant === view.me!.id,
    )) ||
  null;

/**
 * Whether a seat's hand shows as up to this viewer. While a nomination is
 * open the hand is the seat's vote (#291): up if the ballot the viewer can
 * see is 1 or 2, so a secret vote shows only to the storytellers and the
 * seat itself. Otherwise it's the public `handRaised` signal.
 */
export function seatHandRaised(view: GameView, seat: SeatId): boolean {
  if (view.public.nomination) return (view.ballots.votes[seat] ?? 0) > 0;
  return view.public.seatsById[seat]?.handRaised ?? false;
}

/**
 * Whether the viewer's hand is up: their seat's (its vote during a
 * nomination), or a storyteller's own (#277, shown on their camera tile).
 */
export function myHandRaised(view: GameView): boolean {
  if (isStoryteller(view)) {
    return view.public.storytellerHands.includes(view.me!.id);
  }
  const seat = mySeat(view);
  return seat !== null && seatHandRaised(view, seat);
}

/**
 * The command that raises or lowers the viewer's hand ([Space], the menu's
 * Raise Hand), or null if they have none: a seated player's is their seat's;
 * a storyteller's is their own (#277), only in a live game, where their tile
 * shows it. Spectators and unseated players have no hand. During a
 * nomination the engine takes a seat's `raiseHand` as its vote (#291).
 */
export function toggleHandCommand(
  view: GameView,
  live: boolean,
): Command | null {
  const raised = !myHandRaised(view);
  if (isStoryteller(view)) {
    return live ? { type: "raiseStorytellerHand", raised } : null;
  }
  const seat = mySeat(view);
  return seat ? { type: "raiseHand", seat, raised } : null;
}

/**
 * What to show as a seat's name: the occupant's member name, else the
 * storyteller's label, else "". Same rule as the engine's seatDisplayName.
 */
export function seatName(view: GameView, seat: SeatId): string {
  const s = view.public.seatsById[seat];
  if (!s) return "";
  const occupant = s.occupant
    ? view.members.find((m) => m.id === s.occupant)
    : undefined;
  return occupant?.name || s.label || "";
}

/**
 * A member's pronouns as the view has them (#307), "" for none or someone
 * the viewer can't see.
 */
export function memberPronouns(view: GameView, id: MemberId | null): string {
  if (!id) return "";
  return view.members.find((m) => m.id === id)?.pronouns ?? "";
}

/**
 * The pronouns to show for a seat (#307): the occupant's account pronouns,
 * or the storyteller's note on an empty seat. Same rule as the engine's
 * seatPronouns.
 */
export function seatPronouns(view: GameView, seat: SeatId): string {
  const s = view.public.seatsById[seat];
  if (!s) return "";
  return s.occupant ? memberPronouns(view, s.occupant) : s.pronouns;
}

export interface SeatRole {
  role: RoleDefinition;
  alignment: Alignment;
}

/**
 * The character this viewer sees on a seat: the grimoire's (storytellers, or
 * everyone once revealed), else one a storyteller revealed at the end of the
 * game (#242), else a public Traveller, else, on the viewer's own seat, what
 * they were told. Null if they see nothing there.
 */
export function seatRole(view: GameView, seat: SeatId): SeatRole | null {
  const revealed = view.public.revealedRoles ?? {};
  const fromGrimoire =
    view.grimoire?.roles[seat] ??
    (Object.hasOwn(revealed, seat) ? revealed[seat] : undefined);
  if (fromGrimoire) {
    const role = roleById(view, fromGrimoire.roleId);
    return role ? { role, alignment: fromGrimoire.alignment } : null;
  }
  const traveller = roleById(view, view.public.seatsById[seat]?.travellerRole);
  if (traveller) return { role: traveller, alignment: 0 };
  if (view.me && mySeat(view) === seat) {
    const told = roleById(view, view.told[view.me.id]?.roleId);
    if (told) return { role: told, alignment: 0 };
  }
  return null;
}

/** The generic reminders every grimoire offers; their `roleId` is this key. */
export const GENERIC_REMINDERS = ["good", "evil", "custom"] as const;

/** What a reminder token needs to render: `getImage(token)` and its text. */
export interface ReminderToken {
  id: string; // the character's id, or "good" / "evil" / "custom"
  name: string; // the reminder text
  team?: Team;
  edition?: string;
  image?: string | string[];
  imageAlt?: string;
}

/**
 * Turn an engine Reminder (`{ roleId, text }`) into the object the old
 * reminder UI rendered (`{ role, team, edition, image, imageAlt, name }`,
 * with `role` renamed `id` so getImage takes it directly). Good, Evil and
 * custom notes use the generic icons.
 */
export function reminderToken(
  view: GameView,
  reminder: Reminder,
): ReminderToken {
  if ((GENERIC_REMINDERS as readonly string[]).includes(reminder.roleId)) {
    return {
      id: reminder.roleId,
      name: reminder.text,
      imageAlt: reminder.roleId,
    };
  }
  const role = roleById(view, reminder.roleId);
  return {
    id: reminder.roleId,
    name: reminder.text,
    team: role?.team,
    edition: role?.edition,
    image: role?.image,
    imageAlt: role?.imageAlt,
  };
}

export interface TownStats {
  seats: number;
  alive: number;
  /** Living seats plus dead seats that still have their ghost vote. */
  votes: number;
  travellers: number;
  /** Seats that aren't Travellers, capped at 15 (the size of the setup table). */
  nonTravellers: number;
  /** The setup table's team counts for `nonTravellers`, or undefined below 5. */
  setup?: Record<"townsfolk" | "outsider" | "minion" | "demon", number>;
}

/** What the Show Town Square card (#243) counts: nothing secret. */
export interface TownSquareCounts {
  /** Seats that aren't Travellers. */
  players: number;
  /** Of those, the living. */
  alive: number;
  /** The setup table's team counts for `players`, or undefined below 5. */
  setup?: TownStats["setup"];
}

/**
 * The Show Town Square card's counts (#243): players and the living, both
 * without Travellers, and the standard setup for that many players (the
 * same table the town info and the roles modal use, capped at 15).
 */
export function townSquareCounts(view: GameView): TownSquareCounts {
  const players = view.public.seats.filter(
    (id) => seatRole(view, id)?.role.team !== "traveller",
  );
  return {
    players: players.length,
    alive: players.filter((id) => !view.public.seatsById[id].isDead).length,
    setup: townStats(view).setup,
  };
}

/** Player, life and vote counts for the town info panel. */
export function townStats(view: GameView): TownStats {
  const seats = view.public.seats.map((id) => view.public.seatsById[id]);
  const team = (id: SeatId): Team | undefined => seatRole(view, id)?.role.team;
  const travellers = seats.filter((s) => team(s.id) === "traveller").length;
  const alive = seats.filter((s) => !s.isDead).length;
  const nonTravellers = Math.min(seats.length - travellers, 15);
  return {
    seats: seats.length,
    alive,
    votes: alive + seats.filter((s) => s.isDead && !s.ghostVoteUsed).length,
    travellers,
    nonTravellers,
    setup: counts[nonTravellers - 5],
  };
}
