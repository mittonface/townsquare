import { describe, it, expect } from "vitest";
import { view } from "../../engine/index.ts";
import { as, must, seatedGame } from "./fixtures.ts";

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
