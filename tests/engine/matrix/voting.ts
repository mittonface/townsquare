import type { VotingCommand } from "../../../engine/slices/voting.ts";
import type { MatrixRows } from "./shared.ts";

export const rows: MatrixRows<VotingCommand> = {
  nominate: [
    { type: "nominate", nominator: "s1", nominee: "s2" },
    ["storyteller"],
  ],
  vote: [
    { type: "vote", seat: "s1", value: 1 },
    ["storyteller", "ownSeatPlayer"],
  ],
  endNomination: [{ type: "endNomination" }, ["storyteller"]],
};
