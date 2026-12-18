import {
  command,
  reject,
  requireMember,
  system,
  vacate,
  validId,
  validName,
  type Slice,
} from "../core.ts";
import type { Member, MemberId } from "../types.ts";
import {
  boolean,
  literal,
  nullable,
  object,
  optional,
  string,
} from "../validate.ts";
import { validAvatar, type Avatar } from "../avatars.ts";
import { locationOf } from "../state.ts";
import { LISTENER_PATTERN, pruneRetired } from "../voice.ts";
import { settleConversations } from "./conversations.ts";

/** Issued by the host when people connect. */
export type MembershipCommand =
  | {
      type: "addMember";
      member: Omit<Member, "connected" | "avatar" | "pronouns"> & {
        avatar?: Avatar | null;
        pronouns?: string | null;
      };
    }
  | { type: "setConnected"; member: MemberId; connected: boolean }
  // names come from accounts: the host applies a changed display name, even
  // mid-game. Nobody in the game can rename anyone
  | { type: "setMemberName"; member: MemberId; name: string }
  // avatars come from accounts too (#150): the host applies a change at
  // once; null removes it
  | { type: "setMemberAvatar"; member: MemberId; avatar: Avatar | null }
  // pronouns come from accounts too (#307): the host applies a change at
  // once; "" (or only spaces) removes them
  | { type: "setMemberPronouns"; member: MemberId; pronouns: string }
  // the host removes someone from the game: account deletion, or a member
  // taken out of a live game
  | { type: "removeMember"; member: MemberId }
  // a spectator joins voice: the host picks a random listener id for where
  // they are now (engine/voice.ts)
  | { type: "assignListener"; member: MemberId; listener: string }
  // the host's timer drops retired listener ids, in an update that does
  // nothing else (engine/voice.ts, #161)
  | { type: "pruneListeners" };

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
        avatar: optional(nullable(validAvatar)),
        pronouns: optional(nullable(validName)),
        bot: optional(literal(true)),
      }),
    }),
    allowed: system,
    apply({ draft, command: { member } }) {
      if (Object.hasOwn(draft.members, member.id)) {
        reject("member already exists");
      }
      // bots (#248) only play in sandbox games, as players
      if (member.bot && !draft.public.sandbox) {
        reject("bots only play in sandbox games");
      }
      if (member.bot && member.kind !== "player") reject("bots are players");
      const { avatar, pronouns, ...rest } = member;
      const p = pronouns?.trim();
      draft.members[member.id] = {
        ...rest,
        connected: true,
        ...(avatar ? { avatar } : {}),
        ...(p ? { pronouns: p } : {}),
      };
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

  // Their seat stays, empty. Their told info, notebook and requests (sent or
  // received) go, and they leave any conversation (which may end it). Vote
  // history keeps their id: it records who voted.
  removeMember: {
    validate: command("removeMember", { member: validId }),
    allowed: system,
    apply({ draft, command: { member } }) {
      requireMember(draft, member);
      vacate(draft, member);
      delete draft.members[member];
      delete draft.told[member];
      delete draft.notebooks[member];
      draft.requests = draft.requests.filter(
        (r) => r.from !== member && r.to !== member,
      );
      settleConversations(draft);
    },
  },

  assignListener: {
    validate: command("assignListener", {
      member: validId,
      listener: string({ min: 1, max: 80, pattern: LISTENER_PATTERN }),
    }),
    allowed: system,
    apply({ draft, command: { member, listener } }) {
      requireMember(draft, member);
      if (draft.members[member].kind !== "spectator") {
        reject("only spectators get a listener id");
      }
      if (draft.voiceListeners.some((e) => e.member === member)) {
        reject("already has a listener id");
      }
      if (draft.voiceListeners.some((e) => e.id === listener)) {
        reject("listener id in use");
      }
      draft.voiceListeners.push({
        id: listener,
        member,
        at: locationOf(draft, member),
      });
    },
  },

  pruneListeners: {
    validate: command("pruneListeners", {}),
    allowed: system,
    apply({ draft }) {
      if (!pruneRetired(draft)) reject("no retired listener ids");
    },
  },

  setMemberName: {
    validate: command("setMemberName", { member: validId, name: validName }),
    allowed: system,
    apply({ draft, command: { member, name } }) {
      requireMember(draft, member);
      draft.members[member].name = cleanName(name);
    },
  },

  setMemberAvatar: {
    validate: command("setMemberAvatar", {
      member: validId,
      avatar: nullable(validAvatar),
    }),
    allowed: system,
    apply({ draft, command: { member, avatar } }) {
      requireMember(draft, member);
      if (avatar) draft.members[member].avatar = avatar;
      else delete draft.members[member].avatar;
    },
  },

  setMemberPronouns: {
    validate: command("setMemberPronouns", {
      member: validId,
      pronouns: validName,
    }),
    allowed: system,
    apply({ draft, command: { member, pronouns } }) {
      requireMember(draft, member);
      const p = pronouns.trim();
      if (p) draft.members[member].pronouns = p;
      else delete draft.members[member].pronouns;
    },
  },
};
