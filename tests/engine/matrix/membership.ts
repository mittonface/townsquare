import type { MembershipCommand } from "../../../engine/slices/membership.ts";
import type { MatrixRows } from "./shared.ts";

export const rows: MatrixRows<MembershipCommand> = {
  addMember: [
    { type: "addMember", member: { id: "x", kind: "player", name: "X" } },
    ["system"],
  ],
  setMemberName: [
    { type: "setMemberName", member: "p1", name: "New name" },
    ["system"],
  ],
  setMemberAvatar: [
    {
      type: "setMemberAvatar",
      member: "p1",
      avatar: {
        src: "/static/avatars/fox.svg",
        still: "/static/avatars/fox.svg",
      },
    },
    ["system"],
  ],
  setMemberPronouns: [
    { type: "setMemberPronouns", member: "p1", pronouns: "they/them" },
    ["system"],
  ],
  removeMember: [{ type: "removeMember", member: "p1" }, ["system"]],
  assignListener: [
    { type: "assignListener", member: "spec", listener: "listener:abcdefgh" },
    ["system"],
  ],
  pruneListeners: [{ type: "pruneListeners" }, ["system"]],
  setConnected: [
    { type: "setConnected", member: "p1", connected: false },
    ["system"],
  ],
};
