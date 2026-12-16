import {
  actorId,
  reject,
  requireMember,
  storyteller,
  system,
  type Slice,
} from "../core.ts";
import { isStoryteller, memberOf } from "../state.ts";
import type { Member, MemberId } from "../types.ts";

/** Issued by the host when people connect. */
export type MembershipCommand =
  | { type: "addMember"; member: Omit<Member, "connected"> }
  | { type: "setConnected"; member: MemberId; connected: boolean }
  // a member's own name (later it comes from their account). Allowed when the
  // allowSelfNaming setting is on; storytellers can always, via setMemberName
  | { type: "setMyName"; name: string }
  | { type: "setMemberName"; member: MemberId; name: string };

const cleanName = (name: string) => {
  const n = name.trim().slice(0, 40);
  if (!n) reject("name can't be empty");
  return n;
};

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

  setMyName: {
    allowed: (state, actor) =>
      !!memberOf(state, actor) &&
      (state.public.settings.allowSelfNaming || isStoryteller(state, actor)),
    apply({ draft, actor, command: { name } }) {
      draft.members[actorId(actor)].name = cleanName(name);
    },
  },

  setMemberName: {
    allowed: storyteller,
    apply({ draft, command: { member, name } }) {
      requireMember(draft, member);
      draft.members[member].name = cleanName(name);
    },
  },
};
