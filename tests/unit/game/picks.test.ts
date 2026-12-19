import { describe, it, expect } from "vitest";
import { view } from "../../../engine/index.ts";
import type { GameState } from "../../../engine/index.ts";
import {
  canPick,
  canStartBoomdandyVote,
  canStartPickVote,
  myPick,
  pickArrows,
  pickCommand,
  pickStatus,
  toggleContender,
} from "../../../src/game/picks.ts";
import {
  hasNpcMenu,
  npcMenuItems,
  npcUsed,
} from "../../../src/game/npcMenu.ts";
import { as, must, seatedGame, SYSTEM } from "../../helpers/game.ts";

const st = as("st");

/** seatedGame() with the Boomdandy on s2 and the Fiddler in play. */
function game(): GameState {
  let s = seatedGame();
  s = must(s, st, { type: "assignRole", seat: "s2", roleId: "boomdandy" });
  s = must(s, st, { type: "addNpc", roleId: "fiddler" });
  return s;
}

const boomdandy = () =>
  must(game(), st, { type: "startPick", kind: "boomdandy" });
const fiddler = () =>
  must(game(), st, {
    type: "startPick",
    kind: "fiddler",
    contenders: ["s1", "s3"],
  });
const lock = (s: GameState) => {
  for (let i = 0; i < 10; i++) s = must(s, SYSTEM, { type: "tickPick" });
  return s;
};

describe("starting a pick vote from the app", () => {
  it("offers Start Boomdandy vote on the Boomdandy's seat, to the storyteller", () => {
    const v = view(game(), "st");
    expect(canStartBoomdandyVote(v, "s2")).toBe(true);
    expect(canStartBoomdandyVote(v, "s1")).toBe(false);
    // players never see the grimoire, nor start one
    expect(canStartBoomdandyVote(view(game(), "p2"), "s2")).toBe(false);
  });

  it("not at night, nor during a nomination", () => {
    const night = must(game(), st, { type: "setPhase", time: "night" });
    expect(canStartPickVote(view(night, "st"))).toBe(false);
    const nominated = must(game(), st, {
      type: "nominate",
      nominator: "s1",
      nominee: "s2",
    });
    expect(canStartBoomdandyVote(view(nominated, "st"), "s2")).toBe(false);
  });

  it("the Fiddler's NPC menu: Start Fiddler vote and Remove", () => {
    const v = view(game(), "st");
    expect(npcMenuItems(v, "fiddler")).toEqual({
      pick: "fiddler",
      restoreVotes: false,
      ugHat: null,
      removeUgHat: false,
      remove: true,
    });
    expect(npcMenuItems(v, "angel")).toEqual({
      pick: null,
      restoreVotes: false,
      ugHat: null,
      removeUgHat: false,
      remove: true,
    });
    expect(npcMenuItems(v, "ferryman").restoreVotes).toBe(true);
    // players get no menu
    expect(hasNpcMenu(view(game(), "p1"), "fiddler")).toBe(false);
  });

  it("marks the Fiddler used once its vote has run, still offering a restart", () => {
    expect(npcUsed(view(game(), "st"), "fiddler")).toBe(false);
    const ran = must(fiddler(), st, { type: "endPick" });
    expect(npcUsed(view(ran, "p1"), "fiddler")).toBe(true);
    expect(npcMenuItems(view(ran, "st"), "fiddler").pick).toBe("fiddler");
  });

  it("chooses two contenders, a second click taking one back", () => {
    expect(toggleContender([], "s1")).toEqual(["s1"]);
    expect(toggleContender(["s1"], "s1")).toEqual([]);
    expect(toggleContender(["s1"], "s3")).toEqual(["s1", "s3"]);
  });
});

describe("picking from the app", () => {
  it("a seated player picks, changes it, and a second click takes it back", () => {
    let s = boomdandy();
    const p1 = () => view(s, "p1");
    expect(canPick(p1())).toBe(true);
    expect(pickCommand(p1(), "s2")).toEqual({
      type: "pick",
      seat: "s1",
      target: "s2",
    });
    s = must(s, as("p1"), { type: "pick", seat: "s1", target: "s2" });
    expect(myPick(p1())).toBe("s2");
    expect(pickCommand(p1(), "s2")).toEqual({
      type: "pick",
      seat: "s1",
      target: null,
    });
  });

  it("storytellers and spectators don't pick; nobody picks a non-candidate", () => {
    const s = fiddler();
    expect(canPick(view(s, "st"))).toBe(false);
    expect(canPick(view(s, "spec"))).toBe(false);
    expect(pickCommand(view(s, "p1"), "s2")).toBeNull();
  });

  it("nobody picks once the picks lock", () => {
    const s = lock(boomdandy());
    expect(canPick(view(s, "p1"))).toBe(false);
    expect(pickCommand(view(s, "p1"), "s2")).toBeNull();
  });

  it("draws an arrow per pick but a seat's own", () => {
    let s = boomdandy();
    s = must(s, as("p1"), { type: "pick", seat: "s1", target: "s2" });
    s = must(s, as("p2"), { type: "pick", seat: "s2", target: "s2" });
    expect(pickArrows(view(s, "spec"))).toEqual([{ from: "s1", to: "s2" }]);
  });
});

describe("the result", () => {
  it("Boomdandy: the most pointed at", () => {
    let s = boomdandy();
    s = must(s, as("p1"), { type: "pick", seat: "s1", target: "s2" });
    s = must(s, as("p3"), { type: "pick", seat: "s3", target: "s2" });
    s = must(s, as("p2"), { type: "pick", seat: "s2", target: "s1" });
    expect(pickStatus(view(s, "p1"))?.result).toBeNull();
    const status = pickStatus(view(lock(s), "p1"));
    expect(status?.locked).toBe(true);
    expect(status?.result).toBe("Most pointed at: Bob (2)");
    expect(status?.candidates.map((c) => [c.seat, c.count])).toEqual([
      ["s1", 1],
      ["s2", 2],
      ["s3", 0],
      ["s4", 0],
    ]);
  });

  it("Fiddler: the winner, a tie, or nobody", () => {
    let s = fiddler();
    expect(pickStatus(view(lock(s), "st"))?.result).toBe(
      "Nobody chose a winner",
    );
    s = must(s, as("p1"), { type: "pick", seat: "s1", target: "s1" });
    s = must(s, as("p2"), { type: "pick", seat: "s2", target: "s3" });
    expect(pickStatus(view(lock(s), "st"))?.result).toBe(
      "Tie: Alice and Cara, 1 each",
    );
    s = must(s, as("p3"), { type: "pick", seat: "s3", target: "s3" });
    expect(pickStatus(view(lock(s), "st"))?.result).toBe("Cara wins (2 votes)");
  });
});
