import fc from "fast-check";
import type { MembershipCommand } from "../../../engine/slices/membership.ts";
import { avatarOf, memberArb, type Weighted } from "./shared.ts";

// Adding and connecting members is the host's job (the fixture sets it up),
// but a rename (applied by the host) changes what everyone sees.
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
