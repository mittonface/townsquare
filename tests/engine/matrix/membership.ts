import type { MembershipCommand } from "../../../engine/slices/membership.ts";
import type { MatrixRows } from "./shared.ts";

export const rows: MatrixRows<MembershipCommand> = {
  addMember: [
    { type: "addMember", member: { id: "x", kind: "player", name: "X" } },
    ["system"],
  ],
  // any member while allowSelfNaming is on (the default)
  setMyName: [
    { type: "setMyName", name: "New name" },
    ["storyteller", "ownSeatPlayer", "otherPlayer", "spectator"],
  ],
  setMemberName: [
    { type: "setMemberName", member: "p1", name: "New name" },
    ["storyteller"],
  ],
  setConnected: [
    { type: "setConnected", member: "p1", connected: false },
    ["system"],
  ],
};
