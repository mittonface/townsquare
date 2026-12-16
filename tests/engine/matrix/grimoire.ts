import type { GrimoireCommand } from "../../../engine/slices/grimoire.ts";
import type { MatrixRows } from "./shared.ts";

export const rows: MatrixRows<GrimoireCommand> = {
  assignRole: [
    { type: "assignRole", seat: "s1", roleId: "imp" },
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
  removeReminder: [
    { type: "removeReminder", seat: "s1", index: 0 },
    ["storyteller"],
  ],
};
