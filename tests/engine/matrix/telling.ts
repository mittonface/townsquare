import type { TellingCommand } from "../../../engine/slices/telling.ts";
import type { MatrixRows } from "./shared.ts";

export const rows: MatrixRows<TellingCommand> = {
  sendCharacters: [{ type: "sendCharacters" }, ["storyteller"]],
};
