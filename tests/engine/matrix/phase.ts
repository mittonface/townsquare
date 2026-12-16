import type { PhaseCommand } from "../../../engine/slices/phase.ts";
import type { MatrixRows } from "./shared.ts";

export const rows: MatrixRows<PhaseCommand> = {
  setPhase: [{ type: "setPhase", time: "night" }, ["storyteller"]],
  setSetting: [
    { type: "setSetting", key: "secretVote", value: true },
    ["storyteller"],
  ],
};
