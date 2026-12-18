import fc from "fast-check";
import type { Actor, Command, GameState } from "../../../engine/index.ts";
import type { ConversationCommand } from "../../../engine/slices/conversations.ts";
import { PUBLIC_ROOMS } from "../../../engine/index.ts";
import { as } from "../fixtures.ts";
import { memberArb, PLAYERS, type Weighted } from "./shared.ts";

// Ids come from nextId (5 after the fixture), so early ones are likely.
const idArb = (prefix: string) =>
  fc.integer({ min: 5, max: 16 }).map((n) => `${prefix}${n}`);

export const arbitraries: Weighted<ConversationCommand>[] = [
  {
    arbitrary: fc.record({
      type: fc.constant("startConversation" as const),
      with: fc.array(memberArb, { minLength: 1, maxLength: 3 }),
    }),
    weight: 3,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("inviteToConversation" as const),
      conversation: idArb("c"),
      with: fc.array(memberArb, { minLength: 1, maxLength: 3 }),
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("respondToInvite" as const),
      invite: idArb("i"),
      accept: fc.boolean(),
    }),
    weight: 4,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("requestToJoin" as const),
      conversation: idArb("c"),
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("respondToJoinRequest" as const),
      request: idArb("j"),
      accept: fc.boolean(),
    }),
    weight: 3,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("enterConversation" as const),
      conversation: idArb("c"),
    }),
    weight: 3,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("enterRoom" as const),
      room: fc.constantFrom(...PUBLIC_ROOMS.map((r) => r.id)),
    }),
    weight: 1,
  },
  { arbitrary: fc.constant({ type: "leaveConversation" as const }), weight: 1 },
  {
    arbitrary: fc.constant({ type: "recallToTownSquare" as const }),
    weight: 1,
  },
];

/**
 * A step that picks its target from the state it's applied to: random ids
 * rarely match an invite or request, so these make sure the leak tests get
 * deep into conversations (accepted invites, approved requests, spectators
 * listening in). Null when there's nothing to act on.
 */
export type GuidedStep = (state: GameState) => [Actor, Command] | null;

const pick = <T>(list: T[], n: number): T | undefined =>
  list.length ? list[n % list.length] : undefined;

export const guidedStepArb: fc.Arbitrary<GuidedStep> = fc
  .tuple(
    fc.constantFrom(
      "start",
      "more",
      "invite",
      "invite",
      "join",
      "enter",
      "enter",
      "ask",
      "leave",
      "phase",
      "room",
    ),
    fc.nat(),
    fc.boolean(),
  )
  .map(
    ([what, n, accept]): GuidedStep =>
      (state) => {
        const talk = state.conversations;
        if (what === "phase") {
          // nightfall mid-conversation, and conversations started at night
          const time = accept ? "night" : "day";
          return [as("st"), { type: "setPhase", time }];
        }
        if (what === "room") {
          // anyone, spectators and the storyteller (unseen) included, into
          // one of two rooms, so rooms fill up
          const who = pick(["st", "spec", ...PLAYERS, ...PLAYERS], n)!;
          const room = accept ? "tower" : "campfire";
          return [as(who), { type: "enterRoom", room }];
        }
        if (what === "start") {
          // the storyteller half the time, so some last into the night
          const me = accept ? "st" : pick(PLAYERS, n)!;
          const others = ["st", ...PLAYERS].filter((p) => p !== me);
          const invitees = n % 2 ? others : [pick(others, n)!];
          return [as(me), { type: "startConversation", with: invitees }];
        }
        if (what === "invite") {
          const invite = pick(talk.invites, n);
          return invite
            ? [
                as(invite.to),
                { type: "respondToInvite", invite: invite.id, accept },
              ]
            : null;
        }
        if (what === "join") {
          const request = pick(talk.joinRequests, n);
          if (!request) return null;
          const approver = pick(talk.byId[request.conversation].members, n);
          return approver
            ? [
                as(approver),
                { type: "respondToJoinRequest", request: request.id, accept },
              ]
            : null;
        }
        const conversation = pick(Object.keys(talk.byId), n);
        if (!conversation) return null;
        if (what === "enter") {
          const who = accept ? "spec" : "st";
          return [as(who), { type: "enterConversation", conversation }];
        }
        if (what === "ask") {
          return [
            as(pick(PLAYERS, n)!),
            { type: "requestToJoin", conversation },
          ];
        }
        if (what === "more") {
          // a member invites someone not there yet
          const members = talk.byId[conversation].members;
          const inviter = pick(members, n);
          const to = pick(
            ["st", ...PLAYERS].filter((p) => !members.includes(p)),
            n,
          );
          return inviter && to
            ? [
                as(inviter),
                { type: "inviteToConversation", conversation, with: [to] },
              ]
            : null;
        }
        const member = pick(talk.byId[conversation].members, n);
        return member ? [as(member), { type: "leaveConversation" }] : null;
      },
  );
