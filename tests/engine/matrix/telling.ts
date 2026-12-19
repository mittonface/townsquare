import type { TellingCommand } from "../../../engine/slices/telling.ts";
import { players, type MatrixRows } from "./shared.ts";

export const rows: MatrixRows<TellingCommand> = {
  sendCharacters: [{ type: "sendCharacters" }, ["storyteller"]],
  tellPlayer: [
    { type: "tellPlayer", member: "p1", roleId: "imp" },
    ["storyteller"],
  ],
  clearTold: [{ type: "clearTold" }, ["storyteller"]],
  showGrimoire: [{ type: "showGrimoire", seat: "s1" }, ["storyteller"]],
  hideGrimoire: [{ type: "hideGrimoire", seat: "s1" }, ["storyteller"]],
  closeGrimoire: [{ type: "closeGrimoire" }, players],
};
