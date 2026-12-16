import type { MembershipCommand } from "../../../engine/slices/membership.ts";
import type { MatrixRows } from "./shared.ts";

export const rows: MatrixRows<MembershipCommand> = {
  addMember: [
    { type: "addMember", member: { id: "x", kind: "player", name: "X" } },
    ["system"],
  ],
  setConnected: [
    { type: "setConnected", member: "p1", connected: false },
    ["system"],
  ],
};
