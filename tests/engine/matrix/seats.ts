import type { SeatCommand } from "../../../engine/slices/seats.ts";
import { players, type MatrixRows } from "./shared.ts";

export const rows: MatrixRows<SeatCommand> = {
  addSeat: [{ type: "addSeat", name: "New" }, ["storyteller"]],
  removeSeat: [{ type: "removeSeat", seat: "s1" }, ["storyteller"]],
  renameSeat: [
    { type: "renameSeat", seat: "s1", name: "N" },
    ["storyteller", "ownSeatPlayer"],
  ],
  claimSeat: [{ type: "claimSeat", seat: "s4" }, players],
  setDead: [{ type: "setDead", seat: "s1", isDead: true }, ["storyteller"]],
  raiseHand: [
    { type: "raiseHand", seat: "s1", raised: true },
    ["storyteller", "ownSeatPlayer"],
  ],
};
