import type { PickCommand } from "../../../engine/slices/picks.ts";
import type { MatrixRows } from "./shared.ts";

export const rows: MatrixRows<PickCommand> = {
  startPick: [{ type: "startPick", kind: "boomdandy" }, ["storyteller"]],
  // a player picks for their own seat only; storytellers don't pick
  pick: [{ type: "pick", seat: "s1", target: "s2" }, ["ownSeatPlayer"]],
  tickPick: [{ type: "tickPick" }, ["system"]],
  endPick: [{ type: "endPick" }, ["storyteller"]],
};
