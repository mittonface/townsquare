import type { SeatCommand } from "../../../engine/slices/seats.ts";
import { players, type MatrixRows } from "./shared.ts";

export const rows: MatrixRows<SeatCommand> = {
  addSeat: [{ type: "addSeat", label: "Eve" }, ["storyteller"]],
  addSeats: [{ type: "addSeats", count: 2 }, ["storyteller"]],
  setSeatCount: [{ type: "setSeatCount", count: 6 }, ["storyteller"]],
  removeSeat: [
    { type: "removeSeat", seat: "s1", unseat: true },
    ["storyteller"],
  ],
  removeEmptySeat: [{ type: "removeEmptySeat" }, ["storyteller"]],
  setSeatLabel: [
    { type: "setSeatLabel", seat: "s4", label: "N" },
    ["storyteller"],
  ],
  claimSeat: [{ type: "claimSeat", seat: "s4" }, players],
  setDead: [{ type: "setDead", seat: "s1", isDead: true }, ["storyteller"]],
  moveSeat: [{ type: "moveSeat", seat: "s1", toIndex: 2 }, ["storyteller"]],
  swapSeats: [{ type: "swapSeats", a: "s1", b: "s2" }, ["storyteller"]],
  randomizeSeats: [
    { type: "randomizeSeats", order: ["s4", "s3", "s2", "s1"] },
    ["storyteller"],
  ],
  clearSeats: [{ type: "clearSeats" }, ["storyteller"]],
  setPronouns: [
    { type: "setPronouns", seat: "s4", pronouns: "they/them" },
    ["storyteller"],
  ],
  setGhostVoteUsed: [
    { type: "setGhostVoteUsed", seat: "s1", used: true },
    ["storyteller"],
  ],
  restoreGhostVotes: [
    { type: "restoreGhostVotes", announce: true },
    ["storyteller"],
  ],
  setTwoVotes: [
    { type: "setTwoVotes", seat: "s1", hasTwoVotes: true },
    ["storyteller"],
  ],
  setUgHat: [{ type: "setUgHat", seat: null }, ["storyteller"]],
  markSeat: [{ type: "markSeat", seat: "s1" }, ["storyteller"]],
  unseat: [{ type: "unseat", seat: "s1" }, ["storyteller"]],
  lowerHands: [{ type: "lowerHands" }, ["storyteller"]],
  raiseHand: [
    { type: "raiseHand", seat: "s1", raised: true },
    ["storyteller", "ownSeatPlayer"],
  ],
};
