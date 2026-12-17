import fc from "fast-check";
import type {
  Actor,
  ChatChannel,
  Command,
  GameState,
} from "../../../engine/index.ts";
import {
  chatNeighbours,
  type ChatCommand,
} from "../../../engine/slices/chat.ts";
import { as } from "../fixtures.ts";
import { memberArb, type Weighted } from "./shared.ts";

/**
 * Chat messages carry markers naming their thread, so the leak test can tell
 * where a text came from wherever it turns up in a view:
 *   CHAT-PUBLIC   the public chat        CHAT-SPEC  the spectator room
 *   CHAT-DM       a neighbour thread     CHAT-ST    a storyteller thread
 * followed by the sender and, for DMs, the recipient (CHAT-DM-p1-p2).
 */
export const chatText = (
  channel: ChatChannel,
  from: string,
  to?: string,
): string => {
  switch (channel) {
    case "public":
      return `CHAT-PUBLIC-${from}`;
    case "spectators":
      return `CHAT-SPEC-${from}`;
    case "storyteller":
      return `CHAT-ST-${from}${to ? `-${to}` : ""}`;
    case "neighbour":
      return `CHAT-DM-${from}-${to}`;
  }
};

const channelArb = fc.constantFrom(
  "public" as const,
  "neighbour" as const,
  "storyteller" as const,
  "spectators" as const,
);

const threadArb = fc.oneof(
  fc.constantFrom("public", "spectators"),
  memberArb.map((m) => `st:${m}`),
  fc
    .tuple(memberArb, memberArb)
    .map(([a, b]) => (a < b ? `dm:${a}:${b}` : `dm:${b}:${a}`)),
);

// Random senders rarely line up with a channel and a neighbour, so the
// guided steps below are what fill the threads; these send the odd and the
// refused (a spectator in public, a DM across the table).
export const arbitraries: Weighted<ChatCommand>[] = [
  {
    arbitrary: fc
      .tuple(channelArb, fc.option(memberArb, { nil: undefined }))
      .map(([channel, to]) => ({
        type: "sendMessage" as const,
        channel,
        ...(to === undefined ? {} : { to }),
        text: `CHAT-RANDOM-${channel}`,
      })),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("deleteMessage" as const),
      thread: threadArb,
      n: fc.integer({ min: 1, max: 4 }),
    }),
    weight: 1,
  },
];

/** A step that picks its sender and recipient from the state it's applied to. */
export type ChatStep = (state: GameState) => [Actor, Command] | null;

const pick = <T>(list: T[], n: number): T | undefined =>
  list.length ? list[n % list.length] : undefined;

const ofKind = (state: GameState, kind: string) =>
  Object.values(state.members)
    .filter((m) => m.kind === kind)
    .map((m) => m.id);

/**
 * Messages that are allowed when they're sent: every channel, from someone
 * who may post there, to a real neighbour or player; plus storyteller
 * removals of messages that exist.
 */
export const guidedChatStepArb: fc.Arbitrary<ChatStep> = fc
  .tuple(
    fc.constantFrom(
      "public",
      "neighbour",
      "neighbour",
      "toStoryteller",
      "fromStoryteller",
      "spectators",
      "delete",
    ),
    fc.nat(),
    fc.nat(),
  )
  .map(
    ([what, n, m]): ChatStep =>
      (state) => {
        const players = ofKind(state, "player");
        const sts = ofKind(state, "storyteller");
        switch (what) {
          case "public": {
            const from = pick([...players, ...sts], n);
            if (!from) return null;
            return [
              as(from),
              {
                type: "sendMessage",
                channel: "public",
                text: chatText("public", from),
              },
            ];
          }
          case "neighbour": {
            const from = pick(players, n);
            const to = from && pick(chatNeighbours(state.public, from), m);
            if (!from || !to) return null;
            return [
              as(from),
              {
                type: "sendMessage",
                channel: "neighbour",
                to,
                text: chatText("neighbour", from, to),
              },
            ];
          }
          case "toStoryteller": {
            const from = pick(players, n);
            if (!from) return null;
            return [
              as(from),
              {
                type: "sendMessage",
                channel: "storyteller",
                text: chatText("storyteller", from),
              },
            ];
          }
          case "fromStoryteller": {
            const from = pick(sts, n);
            const to = pick(players, m);
            if (!from || !to) return null;
            return [
              as(from),
              {
                type: "sendMessage",
                channel: "storyteller",
                to,
                text: chatText("storyteller", from, to),
              },
            ];
          }
          case "spectators": {
            const from = pick([...ofKind(state, "spectator"), ...sts], n);
            if (!from) return null;
            return [
              as(from),
              {
                type: "sendMessage",
                channel: "spectators",
                text: chatText("spectators", from),
              },
            ];
          }
          case "delete": {
            const st = pick(sts, n);
            const thread = pick(Object.values(state.chat), m);
            const message = thread && pick(thread.messages, n);
            if (!st || !thread || !message) return null;
            return [
              as(st),
              { type: "deleteMessage", thread: thread.id, n: message.n },
            ];
          }
          default:
            return null;
        }
      },
  );
