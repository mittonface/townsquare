import { describe, it, expect } from "vitest";
import { isAllowed, permissions } from "../../engine/index.ts";
import type { Actor, Command, CommandType } from "../../engine/index.ts";
import { SYSTEM, as, must, seatedGame } from "./fixtures.ts";

// p1 sits in s1; p2 and p3 are other seated players; "spec" is a spectator.
const ACTORS: Record<string, Actor> = {
  system: SYSTEM,
  storyteller: as("st"),
  ownSeatPlayer: as("p1"),
  otherPlayer: as("p2"),
  spectator: as("spec"),
  stranger: as("nobody"),
};

type ActorName = keyof typeof ACTORS;

const players: ActorName[] = ["ownSeatPlayer", "otherPlayer"];

/**
 * Every command with a sample payload (acting on p1's seat s1 where relevant)
 * and exactly who may issue it. Adding a command to the engine without a row
 * here fails the "covers every command" test.
 */
const MATRIX: {
  [T in CommandType]: [Extract<Command, { type: T }>, ActorName[]];
} = {
  addMember: [
    { type: "addMember", member: { id: "x", kind: "player", name: "X" } },
    ["system"],
  ],
  setConnected: [
    { type: "setConnected", member: "p1", connected: false },
    ["system"],
  ],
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
  assignRole: [
    { type: "assignRole", seat: "s1", roleId: "imp" },
    ["storyteller"],
  ],
  addReminder: [
    {
      type: "addReminder",
      seat: "s1",
      reminder: { roleId: "imp", text: "Dead" },
    },
    ["storyteller"],
  ],
  removeReminder: [
    { type: "removeReminder", seat: "s1", index: 0 },
    ["storyteller"],
  ],
  sendCharacters: [{ type: "sendCharacters" }, ["storyteller"]],
  setPhase: [{ type: "setPhase", time: "night" }, ["storyteller"]],
  setSetting: [
    { type: "setSetting", key: "secretVote", value: true },
    ["storyteller"],
  ],
  nominate: [
    { type: "nominate", nominator: "s1", nominee: "s2" },
    ["storyteller"],
  ],
  vote: [
    { type: "vote", seat: "s1", value: 1 },
    ["storyteller", "ownSeatPlayer"],
  ],
  endNomination: [{ type: "endNomination" }, ["storyteller"]],
  revealGrimoire: [{ type: "revealGrimoire" }, ["storyteller"]],
  saveNotebook: [
    { type: "saveNotebook", notebook: { encrypted: "x" } },
    players,
  ],
  requestPromotion: [
    { type: "requestPromotion", member: "p2" },
    ["storyteller"],
  ],
  // the fixture below adds request "r5" addressed to p2
  respondToPromotion: [
    { type: "respondToPromotion", request: "r5", accept: true },
    ["otherPlayer"],
  ],
  removeStoryteller: [
    { type: "removeStoryteller", member: "st" },
    ["storyteller"],
  ],
  stepDown: [{ type: "stepDown" }, ["storyteller"]],
};

const state = must(seatedGame(), as("st"), {
  type: "requestPromotion",
  member: "p2",
});

describe("permission matrix", () => {
  it("covers every command", () => {
    expect(Object.keys(MATRIX).sort()).toEqual(Object.keys(permissions).sort());
  });

  it("uses the request id the fixture created", () => {
    expect(state.requests.map((r) => r.id)).toEqual(["r5"]);
  });

  for (const [type, [command, allowed]] of Object.entries(MATRIX)) {
    for (const name of Object.keys(ACTORS) as ActorName[]) {
      const expected = allowed.includes(name);
      it(`${type}: ${name} is ${expected ? "allowed" : "refused"}`, () => {
        expect(isAllowed(state, ACTORS[name], command as Command)).toBe(
          expected,
        );
      });
    }
  }
});
