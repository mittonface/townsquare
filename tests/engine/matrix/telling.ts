import type { TellingCommand } from "../../../engine/slices/telling.ts";
import type { MatrixRows } from "./shared.ts";

export const rows: MatrixRows<TellingCommand> = {
  sendCharacters: [{ type: "sendCharacters" }, ["storyteller"]],
  tellPlayer: [
    { type: "tellPlayer", member: "p1", roleId: "imp" },
    ["storyteller"],
  ],
  clearTold: [{ type: "clearTold" }, ["storyteller"]],
};
