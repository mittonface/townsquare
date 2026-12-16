import { reject, requireMember, system, type Slice } from "../core.ts";
import type { Member, MemberId } from "../types.ts";

/** Issued by the host when people connect. */
export type MembershipCommand =
  | { type: "addMember"; member: Omit<Member, "connected"> }
  | { type: "setConnected"; member: MemberId; connected: boolean };

export const membershipSlice: Slice<MembershipCommand> = {
  addMember: {
    allowed: system,
    apply({ draft, command: { member } }) {
      if (member.id in draft.members) reject("member already exists");
      draft.members[member.id] = { ...member, connected: true };
    },
  },

  setConnected: {
    allowed: system,
    apply({ draft, command: { member, connected } }) {
      requireMember(draft, member);
      draft.members[member].connected = connected;
    },
  },
};
