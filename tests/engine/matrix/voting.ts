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
  startVote: [{ type: "startVote", countdown: true }, ["storyteller"]],
  pauseVote: [{ type: "pauseVote" }, ["storyteller"]],
  resumeVote: [{ type: "resumeVote" }, ["storyteller"]],
  stopVote: [{ type: "stopVote" }, ["storyteller"]],
  setVotingSpeed: [{ type: "setVotingSpeed", ms: 1500 }, ["storyteller"]],
  tickVote: [{ type: "tickVote" }, ["system"]],
  endNomination: [
    { type: "endNomination", at: 1, record: true },
    ["storyteller"],
  ],
};
