import type { GrimoireCommand } from "../../../engine/slices/grimoire.ts";
import type { MatrixRows } from "./shared.ts";

export const rows: MatrixRows<GrimoireCommand> = {
  assignRole: [
    { type: "assignRole", seat: "s1", roleId: "imp", alignment: 2 },
    ["storyteller"],
  ],
  addReminder: [
    {
      type: "addReminder",
      seat: "s1",
      reminder: { roleId: "imp", text: "Dead" },
    },
    ["storyteller"],
  ],
  setAlignment: [
    { type: "setAlignment", seat: "s1", alignment: 2 },
    ["storyteller"],
  ],
  setBluff: [{ type: "setBluff", index: 0, roleId: "imp" }, ["storyteller"]],
  setNightResponded: [
    { type: "setNightResponded", seat: "s1", roleId: "imp", responded: true },
    ["storyteller"],
  ],
  clearRoles: [{ type: "clearRoles" }, ["storyteller"]],
  clearVoteHistory: [{ type: "clearVoteHistory" }, ["storyteller"]],
  assignRoles: [
    { type: "assignRoles", roles: { s1: "imp", s2: "chef" } },
    ["storyteller"],
  ],
  removeReminder: [
    { type: "removeReminder", seat: "s1", index: 0 },
    ["storyteller"],
  ],
};
