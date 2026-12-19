import {
  actorId,
  command,
  MAX_ID,
  reject,
  storyteller,
  validId,
  type Slice,
} from "../core.ts";
import { actorKind } from "../state.ts";
import type {
  ChatChannel,
  ChatThread,
  ChatThreadId,
  GameState,
  Member,
  MemberId,
  PublicState,
  SeatId,
  WhisperSize,
} from "../types.ts";
import { integer, literal, optional, refine, string } from "../validate.ts";

/**
 * Text chat (#112). Who may post and read each channel:
 *
 * | Channel | Posts | Reads |
 * | --- | --- | --- |
 * | `public` | players, storytellers | everyone |
 * | `neighbour` | a player, to the occupant of an adjacent seat **now** | the two players, storytellers |
 * | `storyteller` | the player, any storyteller | that player, storytellers |
 * | `spectators` | spectators, storytellers | spectators, storytellers |
 *
 * Night changes nothing, and private threads are never revealed (not even
 * at the end of the game). A neighbour message, and only one, also leaves
 * a public trace (#333): `public.whispers` (see `whisperSize`). Who reads what is decided in `mayReadThread`,
 * which view.ts uses: a view holds only whole threads its viewer may read.
 */
export type ChatCommand =
  /**
   * `to`: a neighbour's member id (`neighbour`), or the player a storyteller
   * writes to (`storyteller`). Omitted otherwise: a player's `storyteller`
   * message goes to their own thread.
   */
  | { type: "sendMessage"; channel: ChatChannel; to?: MemberId; text: string }
  /** A storyteller removes a message: it stays as a tombstone, without its text. */
  | { type: "deleteMessage"; thread: ChatThreadId; n: number };

/** A message's length, in characters (code points), after trimming. */
export const MAX_CHAT_TEXT = 500;
/** The newest messages kept per thread; older ones drop off (they're in history). */
export const MAX_THREAD_MESSAGES = 200;
/** What a client may send before cleaning: room for padding and surrogates. */
const MAX_RAW_TEXT = MAX_CHAT_TEXT * 4;

/**
 * Neighbour messages leave a public trace everyone sees (#333): clients fly
 * an envelope from the sender's seat to the recipient's, sized by bucket.
 * Only the two seats, the bucket and an id are public; never the text, its
 * exact length or the thread. Messages to or from a storyteller and the
 * spectator room leave none, so nobody can tell that a player is in private
 * contact with the storytellers, by day or by night.
 *
 * The buckets, by length in characters (code points, after cleaning):
 * `small` up to 40 (a word or a quick line), `medium` up to 160 (a few
 * sentences), `large` above (up to MAX_CHAT_TEXT).
 */
export const WHISPER_SIZES: readonly { size: WhisperSize; upTo: number }[] = [
  { size: "small", upTo: 40 },
  { size: "medium", upTo: 160 },
  { size: "large", upTo: Infinity },
];

/** The bucket of a message `length` characters long. */
export const whisperSize = (length: number): WhisperSize =>
  WHISPER_SIZES.find((b) => length <= b.upTo)!.size;

/**
 * The newest whispers kept: enough for clients that miss an update or two,
 * few enough that the list says little about the past.
 */
export const MAX_WHISPERS = 8;

const ID = `[A-Za-z0-9_-]{1,${MAX_ID}}`;
/** Every well-formed thread id. */
export const THREAD_PATTERN = new RegExp(
  `^(public|spectators|st:${ID}|dm:${ID}:${ID})$`,
);

/**
 * Plain text as stored: line breaks as `\n`; other control characters,
 * bidi overrides and isolates (U+202A-202E, U+2066-2069) and zero-width
 * characters (U+200B-200D, U+2060, U+FEFF) removed, so a message can't
 * reorder or hide text, or pass for empty; then trimmed. Never interpreted
 * as HTML: clients render it as text.
 */
export const cleanChatText = (text: string): string =>
  text
    .replace(/\r\n?/g, "\n")
    .replace(
      // eslint-disable-next-line no-control-regex
      /[\u0000-\u0008\u000B-\u001F\u007F-\u009F\u200B-\u200D\u2060\u202A-\u202E\u2066-\u2069\uFEFF]/g,
      "",
    )
    .trim();

/** Characters as people count them (code points, as Postgres' char_length). */
export const chatLength = (text: string): number => [...text].length;

const chatText = refine(string({ max: MAX_RAW_TEXT }), (text) => {
  const clean = cleanChatText(text);
  if (!clean) return "can't be empty";
  if (chatLength(clean) > MAX_CHAT_TEXT) {
    return `must be at most ${MAX_CHAT_TEXT} characters`;
  }
  return undefined;
});

const threadId = string({ min: 1, max: 140, pattern: THREAD_PATTERN });

// ------------------------------------------------------------------ queries

/** The thread between two players. */
export const neighbourThreadId = (a: MemberId, b: MemberId): ChatThreadId =>
  a < b ? `dm:${a}:${b}` : `dm:${b}:${a}`;

/** A player's thread with the storytellers. */
export const storytellerThreadId = (player: MemberId): ChatThreadId =>
  `st:${player}`;

/**
 * Who `member` may message as a neighbour now: the occupants of the two
 * seats beside theirs, living or dead. An empty seat isn't skipped: that
 * side has no partner. Empty if they have no seat. Takes the public state,
 * so a client can ask its view too.
 */
export function chatNeighbours(
  pub: Pick<PublicState, "seats" | "seatsById">,
  member: MemberId,
): MemberId[] {
  const { seats, seatsById } = pub;
  const i = seats.findIndex((id) => seatsById[id]?.occupant === member);
  if (i < 0 || seats.length < 2) return [];
  const n = seats.length;
  const sides = [seats[(i - 1 + n) % n], seats[(i + 1) % n]];
  const out: MemberId[] = [];
  for (const seat of sides) {
    const occupant = seatsById[seat]?.occupant ?? null;
    if (occupant && occupant !== member && !out.includes(occupant)) {
      out.push(occupant);
    }
  }
  return out;
}

/**
 * Whether `viewer` may read `thread`. Storytellers read everything; anyone
 * (even a non-member) the public chat; spectators the spectator room. A
 * player reads their own storyteller thread, and a neighbour thread they're
 * in while the other player is still a player or storyteller in the game:
 * one who left or became a spectator takes the thread out of the player's
 * view (the storytellers still have it), so it never names a spectator.
 */
export function mayReadThread(
  members: Record<MemberId, Member>,
  viewer: Member | null,
  thread: ChatThread,
): boolean {
  if (viewer?.kind === "storyteller") return true;
  switch (thread.channel) {
    case "public":
      return true;
    case "spectators":
      return viewer?.kind === "spectator";
    case "storyteller":
      return viewer?.kind === "player" && thread.players[0] === viewer.id;
    case "neighbour": {
      if (viewer?.kind !== "player" || !thread.players.includes(viewer.id)) {
        return false;
      }
      const other = thread.players.find((p) => p !== viewer.id);
      const kind =
        other && Object.hasOwn(members, other) ? members[other].kind : null;
      return kind === "player" || kind === "storyteller";
    }
    default:
      return false;
  }
}

/** The seat `member` sits in, or null. */
const seatOf = (pub: PublicState, member: MemberId): SeatId | null =>
  pub.seats.find((id) => pub.seatsById[id]?.occupant === member) ?? null;

/**
 * Keep whispers to seats that still exist (apply.ts runs it after every
 * command): a removed seat takes its whispers with it.
 */
export function settleWhispers(state: GameState): void {
  const pub = state.public;
  const there = (seat: SeatId) => Object.hasOwn(pub.seatsById, seat);
  if (pub.whispers.every((w) => there(w.from) && there(w.to))) return;
  pub.whispers = pub.whispers.filter((w) => there(w.from) && there(w.to));
}

/**
 * Keep sender ids honest after anything that changed who is who (apply.ts
 * runs it after every command). A sender who is no longer someone players
 * can see (they left the game, were removed, or became a spectator) loses
 * their id, and only their id: the name stays, as it was when they wrote.
 * The three cases look exactly alike, so a player can't tell that someone
 * became a hidden spectator. Only the spectator room, which no player reads,
 * keeps a spectator's id. (History, not the live game, turns a deleted
 * account into "Deleted player": server/accounts/deletion.js.)
 */
export function settleChat(state: GameState): void {
  for (const thread of Object.values(state.chat)) {
    for (const m of thread.messages) {
      if (m.from === null) continue;
      const kind = Object.hasOwn(state.members, m.from)
        ? state.members[m.from].kind
        : null;
      const hidden =
        kind === null ||
        (kind === "spectator" && thread.channel !== "spectators");
      if (hidden) m.from = null;
    }
  }
}

// ------------------------------------------------------------------- rules

/** Who may post in each channel (targets are checked when it's applied). */
const POSTERS: Record<ChatChannel, readonly string[]> = {
  public: ["player", "storyteller"],
  neighbour: ["player"],
  storyteller: ["player", "storyteller"],
  spectators: ["spectator", "storyteller"],
};

/** The thread a message goes to, or a rejection. */
function threadFor(
  state: GameState,
  sender: Member,
  channel: ChatChannel,
  to: MemberId | undefined,
): { id: ChatThreadId; players: MemberId[] } {
  switch (channel) {
    case "public":
    case "spectators":
      if (to !== undefined) reject(`${channel} messages have no recipient`);
      return { id: channel, players: [] };
    case "storyteller": {
      if (sender.kind === "player") {
        if (to !== undefined)
          reject("your storyteller thread has no recipient");
        return { id: storytellerThreadId(sender.id), players: [sender.id] };
      }
      // a storyteller writes to one player's thread
      if (
        to === undefined ||
        !Object.hasOwn(state.members, to) ||
        state.members[to].kind !== "player"
      ) {
        reject("storyteller messages go to a player");
      }
      return { id: storytellerThreadId(to!), players: [to!] };
    }
    case "neighbour": {
      // the same answer for a stranger, a spectator or a distant player
      if (
        to === undefined ||
        !chatNeighbours(state.public, sender.id).includes(to)
      ) {
        reject("you can only message the players sitting next to you");
      }
      const id = neighbourThreadId(sender.id, to!);
      return { id, players: [sender.id, to!].sort() };
    }
  }
}

export const chatSlice: Slice<ChatCommand> = {
  sendMessage: {
    validate: command("sendMessage", {
      channel: literal("public", "neighbour", "storyteller", "spectators"),
      to: optional(validId),
      text: chatText,
    }),
    allowed: (state, actor, { channel }) => {
      const kind = actorKind(state, actor);
      return !!kind && POSTERS[channel].includes(kind);
    },
    apply({ draft, actor, command: { channel, to, text }, effects }) {
      const sender = draft.members[actorId(actor)];
      const { id, players } = threadFor(draft, sender, channel, to);
      if (!Object.hasOwn(draft.chat, id)) {
        draft.chat[id] = { id, channel, players, next: 1, messages: [] };
      }
      const thread = draft.chat[id];
      const sent = {
        n: thread.next++,
        from: sender.id,
        name: sender.name,
        kind: sender.kind,
        text: cleanChatText(text),
        phase: { ...draft.public.phase },
      };
      thread.messages.push({ ...sent, removed: false });
      if (thread.messages.length > MAX_THREAD_MESSAGES) {
        thread.messages.splice(0, thread.messages.length - MAX_THREAD_MESSAGES);
      }
      effects.push({
        type: "chatMessage",
        gameNumber: draft.gameNumber,
        thread: id,
        channel,
        players: [...players],
        ...sent,
        phase: { ...sent.phase },
      });
      // the public trace of a neighbour message (#333), and only of one
      if (channel === "neighbour") {
        const pub = draft.public;
        pub.whispers.push({
          id: draft.version + 1, // the version this command produces
          from: seatOf(pub, sender.id)!,
          to: seatOf(pub, to!)!,
          size: whisperSize(chatLength(sent.text)),
        });
        if (pub.whispers.length > MAX_WHISPERS) {
          pub.whispers.splice(0, pub.whispers.length - MAX_WHISPERS);
        }
      }
    },
  },

  // Moderation. The message stays as a "removed" tombstone, so readers see
  // that something was taken down and the numbering has no silent gaps; its
  // text is gone from the game (history keeps it, marked removed).
  deleteMessage: {
    validate: command("deleteMessage", {
      thread: threadId,
      n: integer({ min: 1, max: 1_000_000_000 }),
    }),
    allowed: storyteller,
    apply({ draft, actor, command: { thread, n }, effects }) {
      const found = Object.hasOwn(draft.chat, thread)
        ? draft.chat[thread].messages.find((m) => m.n === n)
        : undefined;
      if (!found) reject("no such message");
      if (found!.removed) reject("already removed");
      found!.removed = true;
      found!.text = "";
      effects.push({
        type: "chatMessageRemoved",
        gameNumber: draft.gameNumber,
        thread,
        n,
        by: actorId(actor),
      });
    },
  },
};
