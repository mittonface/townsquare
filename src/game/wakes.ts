/**
 * Night wakes (#389) as the app shows them: the chips' wording and icons,
 * the viewer's open wake, the storytellers' night log. Pure; the engine
 * (engine/slices/wakes.ts) validates everything and keeps each wake to the
 * storytellers and its own player.
 */
import type {
  GameView,
  MemberId,
  SeatId,
  WakeCard,
  WakeChip,
  WakeChipInput,
  WakeReply,
  WakeView,
} from "../../engine/index.ts";
import { officialRoles } from "../../engine/reference/index.ts";
import type { RoleDefinition } from "../../engine/index.ts";
import { isStoryteller, roleById, scriptRoles, seatName } from "./helpers.ts";

/** Chips in one message or answer (the engine's MAX_WAKE_CHIPS). */
export const MAX_WAKE_CHIPS = 12;
/** A custom text chip, in characters (the engine's MAX_WAKE_TEXT). */
export const MAX_WAKE_TEXT = 200;
/** The largest number chip (the engine's MAX_WAKE_NUMBER). */
export const MAX_WAKE_NUMBER = 999;

export interface ReplyChip {
  reply: WakeReply;
  label: string;
  icon: string;
}

/** The quick replies the storyteller's panel offers, in order. */
export const WAKE_REPLIES: readonly ReplyChip[] = [
  { reply: "gotIt", label: "Got it", icon: "thumbs-up" },
  { reply: "yes", label: "Yes", icon: "circle-check" },
  { reply: "no", label: "No", icon: "circle-xmark" },
  { reply: "good", label: "Good", icon: "thumbs-up" },
  { reply: "evil", label: "Evil", icon: "thumbs-down" },
];

/** The quick answers a woken player has. */
export const ANSWER_REPLIES = WAKE_REPLIES.filter((r) =>
  ["gotIt", "yes", "no"].includes(r.reply),
);

/** Numbers as words, for the number chips the panel offers at once. */
export const NUMBER_WORDS = ["Zero", "One", "Two", "Three", "Four", "Five"];

/** A number as the chip says it: a word up to five, else digits. */
export const numberLabel = (value: number): string =>
  NUMBER_WORDS[value] ?? String(value);

export interface InfoCard {
  card: WakeCard;
  text: string;
  /** A Font Awesome icon, unless `image` (an app asset) stands in for it. */
  icon: string;
  /** The night sheet's Demon and Minion info art, where it fits. */
  image?: "demon" | "minion";
  /** The card's colour: a CSS class in WakeChip.vue. */
  tone: "ember" | "sea" | "blood" | "violet" | "moss";
}

/** The info cards, in the storyteller's panel's order. */
export const INFO_CARDS: readonly InfoCard[] = [
  {
    card: "useAbility",
    text: "Use your ability?",
    icon: "moon",
    tone: "ember",
  },
  {
    card: "makeChoice",
    text: "Make a choice",
    icon: "hand-pointer",
    tone: "ember",
  },
  {
    card: "notInPlay",
    text: "These characters are not in play",
    icon: "eye-slash",
    tone: "sea",
  },
  {
    card: "thisIsDemon",
    text: "This is the Demon",
    icon: "dragon",
    image: "demon",
    tone: "blood",
  },
  {
    card: "yourMinions",
    text: "These are your Minions",
    icon: "users",
    image: "minion",
    tone: "blood",
  },
  { card: "youAre", text: "You are", icon: "masks-theater", tone: "violet" },
  {
    card: "thisPlayerIs",
    text: "This player is",
    icon: "eye",
    tone: "violet",
  },
  {
    card: "selectedYou",
    text: "This character selected you",
    icon: "crosshairs",
    tone: "moss",
  },
];

export const infoCard = (card: WakeCard): InfoCard =>
  INFO_CARDS.find((c) => c.card === card)!;

/** A chip's words, for screen readers, the log and tests. */
export function chipText(view: GameView, chip: WakeChip | WakeChipInput) {
  switch (chip.kind) {
    case "reply":
      return WAKE_REPLIES.find((r) => r.reply === chip.reply)!.label;
    case "number":
      return numberLabel(chip.value);
    case "seat":
      return (
        ("name" in chip ? chip.name : seatName(view, chip.seat)) || "Empty seat"
      );
    case "character":
      return roleById(view, chip.role)?.name ?? chip.role;
    case "text":
      return chip.text;
    case "card":
      return infoCard(chip.card).text;
  }
}

/** The wake the viewer has to answer now, if any (the newest open one). */
export function myOpenWake(view: GameView): WakeView | null {
  const me = view.me?.id;
  if (!me || view.me?.kind !== "player") return null;
  // the engine keeps at most one open per player; take the newest anyway
  const open = view.wakes.filter((w) => w.open && w.to === me);
  return open.at(-1) ?? null;
}

/** May the viewer wake this seat's player? Storytellers, a seat with a player. */
export function canWake(view: GameView, seat: SeatId): boolean {
  if (!isStoryteller(view)) return false;
  const occupant = view.public.seatsById[seat]?.occupant;
  return (
    !!occupant &&
    view.members.some((m) => m.id === occupant && m.kind === "player")
  );
}

/** The seats a storyteller can wake, in seating order. */
export const wakeableSeats = (view: GameView): SeatId[] =>
  view.public.seats.filter((seat) => canWake(view, seat));

/** One wake in the night log: one player's message and answer. */
export interface WakeLogEntry {
  wake: WakeView;
  /** The player's name now, or what the seat was called if they've gone. */
  name: string;
  status: "waiting" | "answered" | "closed";
}

/** A send in the night log: the message, and each woken player's answer. */
export interface WakeLogSend {
  id: number;
  phase: WakeView["phase"];
  message: WakeChip[];
  entries: WakeLogEntry[];
  /** Someone is still to answer. */
  open: boolean;
}

/** A night (or day) of the log, newest first. */
export interface WakeLogPhase {
  key: string;
  label: string;
  sends: WakeLogSend[];
}

const memberName = (view: GameView, member: MemberId) =>
  view.members.find((m) => m.id === member)?.name ?? "";

/**
 * The storytellers' night log, newest phase and send first: what each woken
 * player was shown and what they answered.
 */
export function wakeLog(view: GameView): WakeLogPhase[] {
  const phases: WakeLogPhase[] = [];
  const sends = new Map<number, WakeLogSend>();
  for (const wake of view.wakes) {
    let send = sends.get(wake.id);
    if (!send) {
      send = {
        id: wake.id,
        phase: wake.phase,
        message: wake.content?.message ?? [],
        entries: [],
        open: false,
      };
      sends.set(wake.id, send);
      const key = `${wake.phase.time}-${wake.phase.number}`;
      let phase = phases.find((p) => p.key === key);
      if (!phase) {
        const time = wake.phase.time === "night" ? "Night" : "Day";
        phase = { key, label: `${time} ${wake.phase.number}`, sends: [] };
        phases.push(phase);
      }
      phase.sends.push(send);
    }
    send.entries.push({
      wake,
      name: memberName(view, wake.to) || seatName(view, wake.seat) || "Gone",
      status: wake.content?.answer
        ? "answered"
        : wake.open
          ? "waiting"
          : "closed",
    });
    if (wake.open) send.open = true;
  }
  for (const phase of phases) phase.sends.reverse();
  return phases.reverse();
}

/** "Alice", "Alice and Bob", "Alice, Bob and Cara". */
export function joinNames(names: string[]): string {
  if (names.length < 2) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/**
 * The characters a chip can name: the script's (in script order), or with
 * `all` every character, the script's first (custom ones included), then
 * the other official ones by name.
 */
export function wakeCharacters(view: GameView, all: boolean): RoleDefinition[] {
  const own = scriptRoles(view);
  if (!all) return own;
  const seen = new Set(own.map((r) => r.id));
  const rest = [...view.public.script.customRoles, ...officialRoles]
    .filter((r) => {
      if (seen.has(r.id)) return false;
      seen.add(r.id);
      return true;
    })
    .sort((a, b) => a.name.localeCompare(b.name));
  return [...own, ...rest];
}
