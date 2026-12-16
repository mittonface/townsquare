import {
  actorId,
  command,
  reject,
  requireMember,
  storyteller,
  system,
  validId,
  validName,
  type Slice,
} from "../core.ts";
import { isStoryteller, memberOf } from "../state.ts";
import type { Member, MemberId } from "../types.ts";
import { boolean, literal, object } from "../validate.ts";

/** Issued by the host when people connect. */
export type MembershipCommand =
  | { type: "addMember"; member: Omit<Member, "connected"> }
  | { type: "setConnected"; member: MemberId; connected: boolean }
  // a member's own name (later it comes from their account). Allowed when the
  // allowSelfNaming setting is on; storytellers can always, via setMemberName
  | { type: "setMyName"; name: string }
  | { type: "setMemberName"; member: MemberId; name: string };

const cleanName = (name: string) => {
  const n = name.trim();
  if (!n) reject("name can't be empty");
  return n;
};

export const membershipSlice: Slice<MembershipCommand> = {
  addMember: {
    validate: command("addMember", {
      member: object({
        id: validId,
        kind: literal("storyteller", "player", "spectator"),
        name: validName,
      }),
    }),
    allowed: system,
    apply({ draft, command: { member } }) {
      if (Object.hasOwn(draft.members, member.id)) {
        reject("member already exists");
      }
      draft.members[member.id] = { ...member, connected: true };
    },
  },

  setConnected: {
    validate: command("setConnected", { member: validId, connected: boolean }),
    allowed: system,
    apply({ draft, command: { member, connected } }) {
      requireMember(draft, member);
      draft.members[member].connected = connected;
    },
  },

  setMyName: {
    validate: command("setMyName", { name: validName }),
    allowed: (state, actor) =>
      !!memberOf(state, actor) &&
      (state.public.settings.allowSelfNaming || isStoryteller(state, actor)),
    apply({ draft, actor, command: { name } }) {
      draft.members[actorId(actor)].name = cleanName(name);
    },
  },

  setMemberName: {
    validate: command("setMemberName", { member: validId, name: validName }),
    allowed: storyteller,
    apply({ draft, command: { member, name } }) {
      requireMember(draft, member);
      draft.members[member].name = cleanName(name);
    },
  },
};
