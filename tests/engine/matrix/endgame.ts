import type { EndgameCommand } from "../../../engine/slices/endgame.ts";
import type { MatrixRows } from "./shared.ts";

export const rows: MatrixRows<EndgameCommand> = {
  revealGrimoire: [{ type: "revealGrimoire" }, ["storyteller"]],
  revealSeat: [{ type: "revealSeat", seat: "s1" }, ["storyteller"]],
  endGame: [{ type: "endGame", winner: "good" }, ["storyteller"]],
  resetGame: [{ type: "resetGame" }, ["storyteller"]],
};
