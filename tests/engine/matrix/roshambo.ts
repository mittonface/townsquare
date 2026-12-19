import type { RoshamboCommand } from "../../../engine/slices/roshambo.ts";
import { players, type MatrixRows } from "./shared.ts";

// Only players choose (the handler then refuses anyone not playing).
export const rows: MatrixRows<RoshamboCommand> = {
  startRoshambo: [{ type: "startRoshambo", a: "s1", b: "s2" }, ["storyteller"]],
  chooseRoshambo: [{ type: "chooseRoshambo", choice: "rock" }, players],
  endRoshambo: [{ type: "endRoshambo" }, ["storyteller"]],
};
