import type { WakeCommand } from "../../../engine/slices/wakes.ts";
import { players, type MatrixRows } from "./shared.ts";

// Only players answer (the handler then refuses anyone with no open wake).
export const rows: MatrixRows<WakeCommand> = {
  sendWake: [
    {
      type: "sendWake",
      seats: ["s1"],
      message: [{ kind: "card", card: "youAre" }],
    },
    ["storyteller"],
  ],
  answerWake: [
    { type: "answerWake", id: 1, answer: [{ kind: "reply", reply: "yes" }] },
    players,
  ],
  dismissWake: [{ type: "dismissWake", id: 1 }, ["storyteller"]],
  clearWakes: [{ type: "clearWakes" }, ["storyteller"]],
};
