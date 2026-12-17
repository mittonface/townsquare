import { describe, it, expect } from "vitest";
import {
  apply,
  playerResult,
  resolveAlignment,
  view,
} from "../../engine/index.ts";
import { editionScript } from "../../engine/scripts.ts";
import { as, must, seatedGame, SYSTEM } from "./fixtures.ts";

describe("resetGame", () => {
  it("starts a new game with the same members, seats, occupants and script", () => {
    let s = seatedGame();
    s = must(s, as("p1"), {
      type: "saveNotebook",
      notebook: { roles: {}, reminders: {}, notes: "mine" },
    });
    s = must(s, as("st"), { type: "assignRole", seat: "s1", roleId: "imp" });
    s = must(s, as("st"), { type: "sendCharacters" });
    s = must(s, as("st"), { type: "setPhase", time: "night" });
    s = must(s, as("st"), { type: "markSeat", seat: "s2" });
    s = must(s, as("st"), { type: "setDead", seat: "s3", isDead: true });
    s = must(s, as("st"), { type: "nominate", nominator: "s1", nominee: "s2" });
    s = must(s, as("st"), { type: "vote", seat: "s1", value: 1 });
    s = must(s, as("st"), { type: "endNomination" });
    s = must(s, as("st"), { type: "revealGrimoire" });
    const before = s;
    s = must(s, as("st"), { type: "resetGame" });

    expect(s.grimoire).toEqual({
      roles: {},
      reminders: {},
      bluffs: [null, null, null],
      nightProgress: {},
      voteHistory: [],
      revealed: false,
    });
    expect(s.told).toEqual({});
    expect(s.ballots).toEqual({ votes: {} });
    expect(s.public.nomination).toBeNull();
    expect(s.public.markedSeat).toBeNull();
    expect(s.public.phase).toEqual({ time: "day", number: 0 });
    expect(s.public.seatsById.s3.isDead).toBe(false);

    expect(s.members).toEqual(before.members);
    expect(s.public.seats).toEqual(before.public.seats);
    expect(s.public.seatsById.s1.occupant).toBe("p1");
    expect(s.public.script).toEqual(before.public.script);
    expect(s.notebooks).toEqual(before.notebooks);
    expect(view(s, "p2").grimoire).toBeNull();
  });

  it("keeps a custom script and its Fabled/Loric", () => {
    let s = must(seatedGame(), as("st"), {
      type: "loadScript",
      roles: ["washerwoman", "imp", "bureaucrat"],
      meta: { name: "Mine" },
    });
    s = must(s, as("st"), { type: "addNpc", roleId: "sentinel" });
    s = must(s, as("st"), {
      type: "assignRole",
      seat: "s1",
      roleId: "bureaucrat",
    });
    const before = s;
    s = must(s, as("st"), { type: "resetGame" });
    expect(s.public.script).toEqual(before.public.script);
    expect(s.public.script.customRoles).toEqual(
      before.public.script.customRoles,
    );
    expect(s.public.npcs).toEqual(["sentinel"]);
    expect(s.public.seatsById.s1.travellerRole).toBeNull();
  });
});

describe("endGame", () => {
  const st = as("st");

  /** p1 Imp (evil by default), p2 Washerwoman, p3 Scarlet Woman set good, s4 empty. */
  const played = () => {
    let s = seatedGame();
    s = must(s, st, { type: "assignRole", seat: "s1", roleId: "imp" });
    s = must(s, st, { type: "assignRole", seat: "s2", roleId: "washerwoman" });
    s = must(s, st, {
      type: "assignRole",
      seat: "s3",
      roleId: "scarlet_woman",
    });
    s = must(s, st, { type: "setAlignment", seat: "s3", alignment: 1 });
    s = must(s, st, { type: "sendCharacters", overrides: { s2: "chef" } });
    s = must(s, st, { type: "setDead", seat: "s2", isDead: true });
    s = must(s, st, { type: "nominate", nominator: "s1", nominee: "s2" });
    s = must(s, as("p1"), { type: "vote", seat: "s1", value: 1 });
    s = must(s, st, { type: "endNomination", record: true });
    return s;
  };

  it("stores the winner publicly and emits what history needs", () => {
    const s = played();
    const r = apply(s, st, { type: "endGame", winner: "good" });
    if (!r.ok) throw new Error(r.error);
    expect(r.state.public.result).toEqual({ winner: "good" });
    expect(r.state.grimoire.revealed).toBe(false); // revealGrimoire is separate
    expect(view(r.state, "p2").public.result).toEqual({ winner: "good" });
    expect(r.effects).toHaveLength(1);
    const [effect] = r.effects;
    if (effect.type !== "gameEnded") throw new Error("expected gameEnded");
    expect(effect).toMatchObject({
      gameNumber: 1,
      winner: "good",
      script: { edition: { id: "tb" } },
      votes: s.grimoire.voteHistory,
    });
    expect(effect.participants).toEqual([
      expect.objectContaining({ member: "st", seat: null, result: null }),
      {
        member: "p1",
        name: "Alice",
        kind: "player",
        seat: "s1",
        seatIndex: 0,
        character: "imp",
        toldCharacter: "imp",
        alignment: "evil",
        isDead: false,
        result: "loss",
      },
      {
        member: "p2",
        name: "Bob",
        kind: "player",
        seat: "s2",
        seatIndex: 1,
        character: "washerwoman",
        toldCharacter: "chef", // told something else than they were
        alignment: "good",
        isDead: true,
        result: "win",
      },
      expect.objectContaining({
        member: "p3",
        character: "scarlet_woman",
        alignment: "good", // set by the storyteller, not the team
        result: "win",
      }),
      expect.objectContaining({ member: "spec", seat: null, result: null }),
    ]);
  });

  it("leaves players with no character or side without a result", () => {
    const r = apply(seatedGame(), st, { type: "endGame", winner: "evil" });
    if (!r.ok || r.effects[0].type !== "gameEnded")
      throw new Error("no effect");
    expect(r.state.public.result).toEqual({ winner: "evil" });
    for (const p of r.effects[0].participants) {
      expect(p).toMatchObject({ alignment: null, result: null });
    }
  });

  it("is refused a second time, and during a nomination", () => {
    const s = must(played(), st, { type: "endGame", winner: "evil" });
    expect(apply(s, st, { type: "endGame", winner: "good" })).toEqual({
      ok: false,
      error: "the game has already ended",
    });
    const open = must(seatedGame(), st, {
      type: "nominate",
      nominator: "s1",
      nominee: "s2",
    });
    expect(apply(open, st, { type: "endGame", winner: "good" }).ok).toBe(false);
  });

  it("is for storytellers only", () => {
    const s = played();
    for (const who of ["p1", "p2", "spec", "nobody"]) {
      expect(apply(s, as(who), { type: "endGame", winner: "good" }).ok).toBe(
        false,
      );
    }
    expect(apply(s, SYSTEM, { type: "endGame", winner: "good" }).ok).toBe(
      false,
    );
  });

  it("keeps the game going: the grimoire can still be revealed", () => {
    let s = must(played(), st, { type: "endGame", winner: "good" });
    s = must(s, st, { type: "revealGrimoire" });
    expect(s.grimoire.revealed).toBe(true);
    expect(s.public.result).toEqual({ winner: "good" });
  });

  it("resetGame clears the result and starts the next game number", () => {
    let s = must(played(), st, { type: "endGame", winner: "good" });
    expect(s.gameNumber).toBe(1);
    s = must(s, st, { type: "resetGame" });
    expect(s.public.result).toBeNull();
    expect(s.gameNumber).toBe(2);
    const r = apply(s, st, { type: "endGame", winner: "evil" });
    if (!r.ok || r.effects[0].type !== "gameEnded")
      throw new Error("no effect");
    expect(r.effects[0]).toMatchObject({ gameNumber: 2, votes: [] });
    // a reset without ending the game also moves on
    expect(must(s, st, { type: "resetGame" }).gameNumber).toBe(3);
  });
});

describe("alignment and result", () => {
  const script = editionScript("tb")!;

  it("resolves the default alignment from the character's team", () => {
    const side = (role: string | null) => resolveAlignment(script, role, 0);
    expect(side("washerwoman")).toBe("good"); // townsfolk
    expect(side("recluse")).toBe("good"); // outsider
    expect(side("poisoner")).toBe("evil"); // minion
    expect(side("imp")).toBe("evil"); // demon
    expect(side("bureaucrat")).toBeNull(); // traveller: must be set
    expect(side("sentinel")).toBeNull(); // not a player character
    expect(side("nonsense")).toBeNull();
    expect(side(null)).toBeNull();
  });

  it("lets an explicit alignment win over the team", () => {
    expect(resolveAlignment(script, "imp", 1)).toBe("good");
    expect(resolveAlignment(script, "washerwoman", 2)).toBe("evil");
    expect(resolveAlignment(script, "bureaucrat", 2)).toBe("evil");
    expect(resolveAlignment(script, null, 1)).toBe("good");
  });

  it("wins when your side did, loses when not, and is unknown without a side", () => {
    expect(playerResult("good", "good")).toBe("win");
    expect(playerResult("evil", "good")).toBe("loss");
    expect(playerResult("evil", "evil")).toBe("win");
    expect(playerResult(null, "evil")).toBeNull();
  });
});

describe("resetGame during a nomination (#162)", () => {
  it("cancels the host's vote clock", () => {
    let s = must(seatedGame(), as("st"), {
      type: "nominate",
      nominator: "s1",
      nominee: "s2",
    });
    s = must(s, as("st"), { type: "startVote", countdown: false });
    const result = apply(s, as("st"), { type: "resetGame" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state.public.nomination).toBeNull();
    expect(result.effects).toContainEqual({
      type: "voteClock",
      action: "cancel",
    });
  });

  it("sends no cancel when no vote is open", () => {
    const result = apply(seatedGame(), as("st"), { type: "resetGame" });
    expect(result.ok && result.effects).toEqual([]);
  });
});
