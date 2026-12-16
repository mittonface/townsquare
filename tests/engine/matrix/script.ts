import type { ScriptCommand } from "../../../engine/slices/script.ts";
import type { MatrixRows } from "./shared.ts";

export const rows: MatrixRows<ScriptCommand> = {
  setEdition: [{ type: "setEdition", editionId: "bmr" }, ["storyteller"]],
  loadScript: [
    { type: "loadScript", roles: ["washerwoman", "imp"], meta: {} },
    ["storyteller"],
  ],
  addNpc: [{ type: "addNpc", roleId: "sentinel" }, ["storyteller"]],
  removeNpc: [{ type: "removeNpc", roleId: "sentinel" }, ["storyteller"]],
};
