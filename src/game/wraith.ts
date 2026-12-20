/**
 * The Wraith (#354) as the app shows it: the Wraith's eyes, what it saw of
 * other players' wakes (entries in the Log of the Session panel,
 * SessionInfo.vue: quiet on purpose, most people never open it), a woken
 * player's catch notice, and the storytellers' view of all of it. Pure; the engine
 * (engine/slices/wraith.ts) decides what each view holds.
 */
import { reactive } from "vue";
import { wraithModeAt } from "../../engine/wraith.ts";
import type {
  ConversationId,
  GameView,
  MemberId,
  SeatId,
  WakeChip,
  WakeView,
  WraithCheck,
  WraithMode,
  WraithStyle,
} from "../../engine/index.ts";
import { isStoryteller, seatName } from "./helpers.ts";

export interface WraithModeChoice {
  mode: WraithMode;
  label: string;
  icon: string;
  /** What it does, for the button's title and screen readers. */
  hint: string;
}

/** The Wraith's three choices, in the order its control shows them. */
export const WRAITH_MODE_CHOICES: readonly WraithModeChoice[] = [
  {
    mode: "closed",
    label: "Closed",
    icon: "eye-slash",
    hint: "Eyes closed: you see nothing of anyone else's wakes.",
  },
  {
    mode: "peek",
    label: "Peek",
    icon: "eye-low-vision",
    hint: "Peek: you see who the storyteller wakes, not what they're shown.",
  },
  {
    mode: "open",
    label: "Open",
    icon: "eye",
    hint: "Eyes open: you see what each woken player is shown and answers, but each one may catch you looking.",
  },
];

/**
 * The Wraith's three choices in voice (#395): the same modes, listening in
 * on the storyteller's night chats instead of watching wakes.
 */
export const WRAITH_VOICE_CHOICES: readonly WraithModeChoice[] = [
  {
    mode: "closed",
    label: "Closed",
    icon: "eye-slash",
    hint: "Eyes closed: you hear nothing of the storyteller's night chats.",
  },
  {
    mode: "peek",
    label: "Hidden",
    icon: "eye-low-vision",
    hint: "Hidden: you secretly hear and see the storyteller's night chats, your microphone and camera off. Each good player they wake may catch you, and then the storyteller can bring you in.",
  },
  {
    mode: "open",
    label: "Obvious",
    icon: "eye",
    hint: "Obvious: you listen in openly. The storyteller brings you into each chat, where everyone can see and hear you.",
  },
];

/** The viewer's choices as a Wraith: on screen or in voice. */
export const wraithChoices = (view: GameView): readonly WraithModeChoice[] =>
  view.wraithStyle === "voice" ? WRAITH_VOICE_CHOICES : WRAITH_MODE_CHOICES;

/** What the Wraith in voice is told when the night starts (a toast). */
export const WRAITH_VOICE_NIGHT_NOTICE =
  "Wraith: you may listen in on the storyteller's night chats tonight. Choose in the Session panel (the wifi icon, top right).";

/** What the Wraith is told when a storyteller pulls it into a chat. */
export const WRAITH_PULLED_NOTICE =
  "You've been pulled into the storyteller's chat: everyone there can see and hear you now.";

/** What the Wraith is told when the night starts (a toast). */
export const WRAITH_NIGHT_NOTICE =
  "Wraith: you may open your eyes tonight. Choose in the Session panel (the wifi icon, top right).";

/** What a caught player is told. */
export const WRAITH_CAUGHT_NOTICE = "The Wraith saw you wake.";

/** The viewer's eyes, while they're a Wraith who may open them; else null. */
export const myWraithMode = (view: GameView): WraithMode | null =>
  view.me?.kind === "player" ? view.wraithMode : null;

const memberName = (view: GameView, member: MemberId): string =>
  view.members.find((m) => m.id === member)?.name ?? "";

const nameOf = (view: GameView, wake: WakeView) =>
  memberName(view, wake.to) || seatName(view, wake.seat) || "A player";

const phaseLabel = (phase: WakeView["phase"]) =>
  `${phase.time === "night" ? "Night" : "Day"} ${phase.number}`;

/** One line of the session log about what the Wraith saw. */
export interface WraithLogEntry {
  key: string;
  /** When it happened (a version), to order the log. */
  version: number;
  kind: "woken" | "answered";
  text: string;
  /** The chips seen with it: what was sent, or the answer; none for a peek. */
  chips: WakeChip[];
}

/**
 * What the viewer saw of other players' wakes as a Wraith, oldest first:
 * who was woken (and what they were shown, with open eyes), and their
 * answers seen. Empty for anyone else: no view but a Wraith's holds
 * another player's wake.
 */
export function wraithLog(view: GameView): WraithLogEntry[] {
  const me = view.me?.id;
  if (!me || view.me?.kind !== "player") return [];
  const out: WraithLogEntry[] = [];
  for (const wake of view.wakes) {
    if (wake.to === me) continue;
    const name = nameOf(view, wake);
    const key = `${wake.id}:${wake.to}`;
    out.push({
      key: `${key}:woken`,
      version: wake.id,
      kind: "woken",
      text: `${phaseLabel(wake.phase)}: ${name} was woken`,
      chips: wake.content?.message ?? [],
    });
    const said = wake.content?.answer;
    if (said && wake.closedAt !== null) {
      out.push({
        key: `${key}:answered`,
        version: wake.closedAt,
        kind: "answered",
        text: `${name} answered`,
        chips: said,
      });
    }
  }
  return out.sort((a, b) => a.version - b.version);
}

/** The viewer's own wakes the Wraith was caught watching (keys). */
export const caughtWakes = (view: GameView): string[] => {
  const me = view.me?.id;
  return view.wakes
    .filter((w) => w.to === me && w.wraithSaw)
    .map((w) => `${w.id}:${w.to}`);
};

/** Is this seat's character the Wraith, as a storyteller sees it? */
export const seatIsWraith = (view: GameView, seat: SeatId): boolean =>
  isStoryteller(view) && view.grimoire?.roles[seat]?.roleId === "wraith";

/** The Wraith's catch chance, for storytellers; null for anyone else. */
export const wraithCatchChance = (view: GameView): number | null =>
  isStoryteller(view) ? view.wraith?.catchChance ?? null : null;

/** A seat's Wraith's eyes now, as storytellers see them. */
export function seatWraithMode(view: GameView, seat: SeatId): WraithMode {
  const occupant = view.public.seatsById[seat]?.occupant;
  if (!occupant || !view.wraith) return "closed";
  // in voice (#395): how it listens in
  if (view.wraith.style === "voice") {
    return Object.hasOwn(view.wraith.listening, occupant)
      ? view.wraith.listening[occupant]
      : "closed";
  }
  return wraithModeAt(view.wraith.modes[occupant], view.version);
}

/**
 * For the storytellers' night log: what a Wraith saw of this wake and
 * whether it was caught, e.g. "Alice (Wraith) peeked", "Alice (Wraith)
 * watched: rolled 42 against 7%, not caught" (caught below the chance).
 * Null if no Wraith saw it (or for anyone else).
 */
export function wraithNote(view: GameView, wake: WakeView): string | null {
  if (!isStoryteller(view) || !view.wraith) return null;
  const notes: string[] = [];
  for (const [member, switches] of Object.entries(view.wraith.modes)) {
    if (member === wake.to || wake.phase.time !== "night") continue;
    const mode = wraithModeAt(switches, wake.id);
    if (mode === "closed") continue;
    const who = memberName(view, member) || "The Wraith";
    if (mode === "peek") {
      notes.push(`${who} (Wraith) peeked`);
      continue;
    }
    const roll = view.wraith.rolls.find(
      (r) => r.id === wake.id && r.to === wake.to && r.wraith === member,
    );
    notes.push(
      roll
        ? `${who} (Wraith) watched: rolled ${roll.roll} against ${roll.chance}%, ${roll.caught ? "caught" : "not caught"}`
        : `${who} (Wraith) watched`,
    );
  }
  return notes.length ? notes.join("; ") : null;
}

/**
 * "Eyes closed", "Peeking", "Eyes open": a Wraith's eyes in words; in voice
 * (#395) "Eyes closed", "Listening hidden", "Listening openly".
 */
export const wraithModeWords = (
  mode: WraithMode,
  style: WraithStyle = "screen",
): string =>
  style === "voice"
    ? {
        closed: "Eyes closed",
        peek: "Listening hidden",
        open: "Listening openly",
      }[mode]
    : { closed: "Eyes closed", peek: "Peeking", open: "Eyes open" }[mode];

/** Log entries kept on this client (#354), whose and which game's. */
const kept = reactive({ owner: "", entries: [] as WraithLogEntry[] });

/** Entries kept on this client at most, oldest dropped first. */
export const MAX_KEPT_WRAITH_LOG = 400;

const ownerOf = (view: GameView) => `${view.me?.id ?? ""}:${view.gameNumber}`;

/** `wraithLog(view)` with the entries kept for this viewer and game. */
export function keptWraithLog(view: GameView): WraithLogEntry[] {
  const now = wraithLog(view);
  if (kept.owner !== ownerOf(view)) return now;
  const keys = new Set(now.map((e) => e.key));
  return [...kept.entries.filter((e) => !keys.has(e.key)), ...now].sort(
    (a, b) => a.version - b.version,
  );
}

/**
 * Keep what the Wraith saw on this client (WraithNotices.vue, on every
 * view), so a storyteller clearing the night log (`clearWakes`) or old
 * wakes dropping off it doesn't take entries out of the Wraith's Log: what
 * it saw stays seen, and nothing changes there while its eyes are closed.
 * A new game, or another viewer, starts over.
 */
export function rememberWraithLog(view: GameView): void {
  const entries = keptWraithLog(view);
  kept.owner = ownerOf(view);
  kept.entries = entries.slice(-MAX_KEPT_WRAITH_LOG);
}

// ------------------------------------------------- the Wraith in voice (#395)

/** The game's Wraith style, for storytellers; null for anyone else. */
export const wraithStyle = (view: GameView): WraithStyle | null =>
  isStoryteller(view) ? view.wraith?.style ?? null : null;

/** "On screen" or "In voice chats". */
export const wraithStyleWords = (style: WraithStyle): string =>
  style === "voice" ? "in voice chats" : "on screen";

/**
 * Does the viewer, a Wraith listening in, hear this chat? Its view lists
 * the chats it hears whole (other players only see the storytellers
 * there), and it isn't in them.
 */
export function wraithHears(view: GameView, conversation: ConversationId) {
  const me = view.me?.id;
  if (!me || view.wraithStyle !== "voice") return false;
  if (view.wraithMode === null || view.wraithMode === "closed") return false;
  const c = view.conversations.byId[conversation];
  if (!c || c.members.includes(me)) return false;
  const kind = (id: MemberId) => view.members.find((m) => m.id === id)?.kind;
  return (
    c.members.some((m) => kind(m) === "storyteller") &&
    c.members.some((m) => kind(m) === "player")
  );
}

/** One Wraith, as the storytellers see it in one of their night chats. */
export interface WraithChatNote {
  wraith: MemberId;
  /** Its name, "Alice (Wraith)". */
  who: string;
  /** "listening hidden", "listening openly", "eyes closed", "pulled in". */
  status: string;
  /** What the storytellers were told per invite: rolls and suggestions. */
  lines: string[];
  /** The app suggests pulling it in (a catch, an evil player, obvious). */
  suggest: boolean;
  /** It can be pulled in now (not there yet, a player there with them). */
  canPull: boolean;
}

const checkLine = (view: GameView, k: WraithCheck): string => {
  const name = memberName(view, k.to) || "the player";
  if (k.why === "evil") return `${name} is evil: pull the Wraith in`;
  if (k.why === "obvious") return `obvious to ${name}: pull the Wraith in`;
  return `${name}: rolled ${k.roll} against ${k.chance}%, ${k.pullIn ? "caught: pull the Wraith in" : "not caught"}`;
};

/**
 * For storytellers, at night in the voice style (#395): each Wraith in play
 * and what they should know about it in this chat. Empty for anyone else.
 */
export function wraithChatNotes(
  view: GameView,
  conversation: ConversationId,
): WraithChatNote[] {
  const w = view.wraith;
  if (!isStoryteller(view) || !w || w.style !== "voice") return [];
  if (view.public.phase.time !== "night") return [];
  if (view.grimoire?.characterRules.wraith !== true) return [];
  const c = view.conversations.byId[conversation];
  if (!c) return [];
  const kind = (id: MemberId) => view.members.find((m) => m.id === id)?.kind;
  if (!c.members.some((m) => kind(m) === "storyteller")) return [];
  const notes: WraithChatNote[] = [];
  for (const seat of view.public.seats) {
    const wraith = view.public.seatsById[seat]?.occupant;
    if (!wraith || !seatIsWraith(view, seat) || kind(wraith) !== "player") {
      continue;
    }
    const who = `${memberName(view, wraith) || "The Wraith"} (Wraith)`;
    const here = c.members.includes(wraith);
    const checks = w.checks.filter(
      (k) => k.conversation === conversation && k.wraith === wraith,
    );
    const invited = view.conversations.invites
      .filter((i) => i.conversation === conversation)
      .map((i) => i.to);
    const others = [...c.members, ...invited].some(
      (m) => m !== wraith && kind(m) === "player",
    );
    const listening = Object.hasOwn(w.listening, wraith)
      ? w.listening[wraith]
      : null;
    const pulled = w.pulled[wraith]?.conversation === conversation;
    notes.push({
      wraith,
      who,
      status: pulled
        ? "pulled in"
        : here
          ? "in this chat"
          : listening === "open"
            ? "listening openly"
            : listening
              ? "listening hidden"
              : "eyes closed",
      lines: checks.map((k) => checkLine(view, k)),
      suggest: !here && checks.some((k) => k.pullIn),
      canPull: !here && others,
    });
  }
  return notes;
}

/** A new check since `before` that suggests a pull-in (for a toast). */
export function newPullSuggestions(
  before: GameView,
  after: GameView,
): string[] {
  if (!isStoryteller(after) || !after.wraith) return [];
  const key = (k: WraithCheck) => `${k.conversation}:${k.to}:${k.wraith}`;
  const known = new Set((before.wraith?.checks ?? []).map(key));
  return after.wraith.checks
    .filter((k) => k.pullIn && !known.has(key(k)))
    .map((k) => `Wraith: ${checkLine(after, k)} (Chats panel).`);
}
