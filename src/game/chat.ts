/**
 * Text chat (#112) for components: the threads in the viewer's view, unread
 * counts, who the viewer (or anyone seated) may message as a neighbour, and
 * sending. The engine decides everything (engine/slices/chat.ts): a view
 * already holds only the threads its viewer may read, and the engine refuses
 * what isn't allowed. These helpers only read it; nothing here is visual.
 *
 * Message text is plain text: render it with `{{ }}` or `textContent`, never
 * `v-html`.
 */
import { computed, reactive, type ComputedRef } from "vue";
import { chatNeighbours } from "../../engine/slices/chat.ts";
import type {
  ChatChannel,
  ChatMessage,
  ChatThread,
  ChatThreadId,
  GameView,
  MemberId,
} from "../../engine/index.ts";
import type { GameClient, SendResult } from "./client.ts";

export { MAX_CHAT_TEXT } from "../../engine/slices/chat.ts";

/** The order threads are listed in: public first, the spectator room last. */
const ORDER: Record<ChatChannel, number> = {
  public: 0,
  storyteller: 1,
  neighbour: 2,
  spectators: 3,
};

/** A thread as a chat panel lists it. */
export interface ChatThreadSummary {
  id: ChatThreadId;
  channel: ChatChannel;
  /**
   * Who the thread is with, from the viewer's side: the other player of a
   * neighbour thread (for a storyteller, both players), the player of a
   * storyteller thread (for a player: nobody, it's with the storytellers).
   */
  with: MemberId[];
  messages: ChatMessage[];
  /** Messages from others the viewer hasn't marked read (removed ones don't count). */
  unread: number;
  /** Whether the viewer may post in it now (e.g. still neighbours). */
  canPost: boolean;
}

/** The threads in a view, in panel order. */
export const chatThreads = (view: GameView): ChatThread[] =>
  Object.values(view.chat ?? {}).sort(
    (a, b) => ORDER[a.channel] - ORDER[b.channel] || a.id.localeCompare(b.id),
  );

/** Who `member` may message as a neighbour now (see the engine's chatNeighbours). */
export const neighbourTargets = (
  view: GameView,
  member: MemberId | null = view.me?.id ?? null,
): MemberId[] => (member ? chatNeighbours(view.public, member) : []);

/**
 * For every seated player, the neighbours they may message now. For a
 * storyteller's overview; seats are public, so any viewer can ask.
 */
export function neighbourDmsBySeatedPlayer(
  view: GameView,
): Record<MemberId, MemberId[]> {
  const out: Record<MemberId, MemberId[]> = {};
  for (const seat of view.public.seats) {
    const occupant = view.public.seatsById[seat]?.occupant;
    if (occupant) out[occupant] = chatNeighbours(view.public, occupant);
  }
  return out;
}

/** Who a thread is with, from the viewer's side (see ChatThreadSummary.with). */
export function threadWith(view: GameView, thread: ChatThread): MemberId[] {
  return thread.players.filter((p) => p !== view.me?.id);
}

/** Whether the viewer may post in `thread` now. Mirrors the engine's rules. */
export function canPostIn(view: GameView, thread: ChatThread): boolean {
  const me = view.me;
  if (!me) return false;
  switch (thread.channel) {
    case "public":
      return me.kind !== "spectator";
    case "spectators":
      return me.kind !== "player";
    case "storyteller":
      return (
        me.kind === "storyteller" ||
        (me.kind === "player" && thread.players[0] === me.id)
      );
    case "neighbour": {
      if (me.kind !== "player" || !thread.players.includes(me.id)) {
        return false;
      }
      const other = thread.players.find((p) => p !== me.id);
      return !!other && neighbourTargets(view, me.id).includes(other);
    }
  }
}

/** Messages from others after `lastRead` (a message number), not removed. */
export const unreadCount = (
  thread: ChatThread,
  me: MemberId | null,
  lastRead = 0,
): number =>
  thread.messages.filter((m) => m.n > lastRead && !m.removed && m.from !== me)
    .length;

/**
 * The command that sends `text` to a thread the viewer can see: public, the
 * spectator room, their storyteller thread, a neighbour thread, or (for a
 * storyteller) a player's storyteller thread.
 */
export function messageTo(
  view: GameView,
  thread: Pick<ChatThread, "channel" | "players">,
  text: string,
) {
  const me = view.me?.id;
  const { channel, players } = thread;
  let to: MemberId | undefined;
  if (channel === "neighbour") to = players.find((p) => p !== me);
  if (channel === "storyteller" && view.me?.kind === "storyteller") {
    to = players[0];
  }
  return {
    type: "sendMessage" as const,
    channel,
    ...(to === undefined ? {} : { to }),
    text,
  };
}

/**
 * Where the viewer last read up to (message numbers), per game and thread:
 * keys are `lastReadKey(gameNumber, thread)`. A new game's threads start
 * over at 1, so a position from the last game must not hide them.
 */
export type LastRead = Record<string, number>;

/** The LastRead key of a thread in a game. */
export const lastReadKey = (gameNumber: number, thread: ChatThreadId) =>
  `${gameNumber}/${thread}`;

export interface Chat {
  /** The viewer's threads, in panel order, with unread counts. */
  threads: ComputedRef<ChatThreadSummary[]>;
  /** Unread messages across every thread. */
  unreadTotal: ComputedRef<number>;
  /** The players the viewer may message as a neighbour now. */
  neighbours: ComputedRef<MemberId[]>;
  /** For every seated player, the neighbours they may message now. */
  neighbourDms: ComputedRef<Record<MemberId, MemberId[]>>;
  /** Mark a thread read up to its newest message. */
  markRead(thread: ChatThreadId): void;
  /** Send to a channel; `to` as the engine's sendMessage. Never throws. */
  send(channel: ChatChannel, text: string, to?: MemberId): Promise<SendResult>;
  /**
   * Send to a neighbour or storyteller thread that doesn't exist yet, or any
   * thread: the recipient is worked out from the thread.
   */
  sendTo(
    thread: Pick<ChatThread, "channel" | "players">,
    text: string,
  ): Promise<SendResult>;
}

/**
 * Chat for a component: reactive over `client.view`. Last-read positions are
 * kept in memory, per game and thread; pass `lastRead` to keep them
 * elsewhere, e.g. a Pinia store.
 */
export function useChat(
  client: GameClient,
  lastRead: LastRead = reactive({}),
): Chat {
  const view = computed(() => client.view.value);
  const threads = computed(() =>
    chatThreads(view.value).map((thread) => ({
      id: thread.id,
      channel: thread.channel,
      with: threadWith(view.value, thread),
      messages: thread.messages,
      unread: unreadCount(
        thread,
        view.value.me?.id ?? null,
        lastRead[lastReadKey(view.value.gameNumber, thread.id)] ?? 0,
      ),
      canPost: canPostIn(view.value, thread),
    })),
  );
  return {
    threads,
    unreadTotal: computed(() =>
      threads.value.reduce((sum, t) => sum + t.unread, 0),
    ),
    neighbours: computed(() => neighbourTargets(view.value)),
    neighbourDms: computed(() => neighbourDmsBySeatedPlayer(view.value)),
    markRead(id) {
      const thread = view.value.chat?.[id];
      if (!thread) return;
      lastRead[lastReadKey(view.value.gameNumber, id)] = thread.next - 1;
    },
    send(channel, text, to) {
      return client.send({
        type: "sendMessage",
        channel,
        ...(to === undefined ? {} : { to }),
        text,
      });
    },
    sendTo(thread, text) {
      return client.send(messageTo(view.value, thread, text));
    },
  };
}
