import fc from "fast-check";
import type { Actor } from "../../../engine/index.ts";
import type { MembershipCommand } from "../../../engine/slices/membership.ts";
import { SYSTEM } from "../fixtures.ts";
import { avatarOf, memberArb, pronounsOf, type Weighted } from "./shared.ts";

// Adding and connecting members is the host's job (the fixture sets most of
// it up, joinStepArb the rest); renames and removals change what everyone
// sees.
export const arbitraries: Weighted<MembershipCommand>[] = [
  {
    arbitrary: fc.record({
      type: fc.constant("setMemberName" as const),
      member: memberArb,
      name: fc.constantFrom("Zed", "", "  Zoe "),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("removeMember" as const),
      member: memberArb,
    }),
    weight: 1,
  },
  // an account's avatar changed (#150): always the member's own marker
  {
    arbitrary: fc.tuple(memberArb, fc.boolean()).map(([member, set]) => ({
      type: "setMemberAvatar" as const,
      member,
      avatar: set ? avatarOf(member) : null,
    })),
    weight: 1,
  },
  // an account's pronouns changed (#307): the member's own marker, or none
  {
    arbitrary: fc.tuple(memberArb, fc.boolean()).map(([member, set]) => ({
      type: "setMemberPronouns" as const,
      member,
      pronouns: set ? pronounsOf(member) : "",
    })),
    weight: 1,
  },
  // a spectator joining voice (the host picks the id)
  {
    arbitrary: fc.record({
      type: fc.constant("assignListener" as const),
      member: memberArb,
      listener: fc.constantFrom(
        "listener:LISTEN-1",
        "listener:LISTEN-2",
        "listener:LISTEN-3",
        "listener:LISTEN-4",
      ),
    }),
    weight: 2,
  },
  // the host's timer drops retired listener ids (#161)
  {
    arbitrary: fc.constant({ type: "pruneListeners" as const }),
    weight: 1,
  },
];

/**
 * Someone joins late, or comes back after being removed, as any kind: a
 * second spectator, a re-added id, a storyteller arriving mid-game (#163).
 * Applied by the host, as a join is.
 */
export const joinStepArb = fc
  .tuple(
    memberArb,
    fc.constantFrom(
      "storyteller" as const,
      "player" as const,
      "spectator" as const,
    ),
    fc.boolean(),
    fc.boolean(),
  )
  .map(([id, kind, withAvatar, withPronouns]): [Actor, MembershipCommand] => [
    SYSTEM,
    {
      type: "addMember",
      member: {
        id,
        kind,
        name: `Late ${id}`,
        ...(withAvatar ? { avatar: avatarOf(id) } : {}),
        ...(withPronouns ? { pronouns: pronounsOf(id) } : {}),
      },
    },
  ]);
