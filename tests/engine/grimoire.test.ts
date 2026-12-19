import { describe, it, expect } from "vitest";
import { apply, view } from "../../engine/index.ts";
import { as, must, seatedGame } from "./fixtures.ts";

describe("grimoire", () => {
  it("assigns a role and an alignment in one step", () => {
    let s = seatedGame();
    s = must(s, as("st"), {
      type: "assignRole",
      seat: "s1",
      roleId: "chef",
      alignment: 2,
    });
    expect(s.grimoire.roles.s1).toEqual({ roleId: "chef", alignment: 2 });
    // without one, the alignment is the role's own (0), as before
    s = must(s, as("st"), { type: "assignRole", seat: "s1", roleId: "imp" });
    expect(s.grimoire.roles.s1).toEqual({ roleId: "imp", alignment: 0 });
    const noRole = apply(s, as("st"), {
      type: "assignRole",
      seat: "s1",
      roleId: null,
      alignment: 1,
    });
    expect(noRole).toEqual({ ok: false, error: "an alignment needs a role" });
  });

  it("clearVoteHistory empties the history and nothing else", () => {
    let s = seatedGame();
    s = must(s, as("st"), { type: "nominate", nominator: "s1", nominee: "s2" });
    s = must(s, as("st"), { type: "endNomination", record: true });
    s = must(s, as("st"), { type: "assignRole", seat: "s1", roleId: "imp" });
    expect(s.grimoire.voteHistory).toHaveLength(1);
    s = must(s, as("st"), { type: "clearVoteHistory" });
    expect(s.grimoire.voteHistory).toEqual([]);
    expect(s.grimoire.roles.s1.roleId).toBe("imp");
  });

  it("assignRoles sets and clears the public Traveller role", () => {
    let s = seatedGame();
    s = must(s, as("st"), {
      type: "assignRoles",
      roles: { s1: "bureaucrat", s2: "imp" },
    });
    expect(s.public.seatsById.s1.travellerRole).toBe("bureaucrat");
    expect(s.public.seatsById.s2.travellerRole).toBeNull();
    s = must(s, as("st"), {
      type: "assignRoles",
      roles: { s1: "chef" },
    });
    expect(s.public.seatsById.s1.travellerRole).toBeNull();
    expect(s.grimoire.roles.s1.roleId).toBe("chef");
  });

  it("sets alignment only where there is a role", () => {
    let s = seatedGame();
    expect(
      apply(s, as("st"), { type: "setAlignment", seat: "s1", alignment: 2 }).ok,
    ).toBe(false);
    s = must(s, as("st"), { type: "assignRole", seat: "s1", roleId: "imp" });
    s = must(s, as("st"), { type: "setAlignment", seat: "s1", alignment: 2 });
    expect(s.grimoire.roles.s1).toEqual({ roleId: "imp", alignment: 2 });
    expect(
      apply(s, as("st"), {
        type: "setAlignment",
        seat: "s1",
        alignment: 3 as 2,
      }).ok,
    ).toBe(false);
  });

  it("sets and clears bluffs", () => {
    let s = seatedGame();
    s = must(s, as("st"), { type: "setBluff", index: 1, roleId: "chef" });
    expect(s.grimoire.bluffs).toEqual([null, "chef", null]);
    s = must(s, as("st"), { type: "setBluff", index: 1, roleId: null });
    expect(s.grimoire.bluffs).toEqual([null, null, null]);
    expect(
      apply(s, as("st"), { type: "setBluff", index: 3 as 2, roleId: "x" }).ok,
    ).toBe(false);
  });

  it("accepts a bluff that is a character already in play (Pope games)", () => {
    let s = seatedGame();
    s = must(s, as("st"), { type: "assignRole", seat: "s1", roleId: "chef" });
    s = must(s, as("st"), { type: "setBluff", index: 0, roleId: "chef" });
    expect(s.grimoire.bluffs).toEqual(["chef", null, null]);
    expect(s.grimoire.roles.s1?.roleId).toBe("chef");
  });

  it("tracks night responses", () => {
    let s = seatedGame();
    s = must(s, as("st"), {
      type: "setNightResponded",
      seat: "s1",
      roleId: "imp",
      responded: true,
    });
    expect(s.grimoire.nightProgress).toEqual({ s1: { imp: true } });
    expect(
      apply(s, as("st"), {
        type: "setNightResponded",
        seat: "s99",
        roleId: "imp",
        responded: true,
      }).ok,
    ).toBe(false);
  });

  it("assigns many roles at once, validating the seats", () => {
    const s = must(seatedGame(), as("st"), {
      type: "assignRoles",
      roles: { s1: "imp", s3: "chef" },
    });
    expect(s.grimoire.roles).toEqual({
      s1: { roleId: "imp", alignment: 0 },
      s3: { roleId: "chef", alignment: 0 },
    });
    const bad = apply(s, as("st"), {
      type: "assignRoles",
      roles: { s2: "monk", s99: "x" },
    });
    expect(bad.ok).toBe(false);
    expect(s.grimoire.roles.s2).toBeUndefined();
  });

  describe("clearRoles (storyteller)", () => {
    const played = () => {
      let s = seatedGame();
      s = must(s, as("st"), { type: "assignRole", seat: "s1", roleId: "imp" });
      s = must(s, as("st"), {
        type: "addReminder",
        seat: "s1",
        reminder: { roleId: "imp", text: "Dead" },
      });
      s = must(s, as("st"), { type: "setBluff", index: 0, roleId: "chef" });
      s = must(s, as("st"), {
        type: "setNightResponded",
        seat: "s1",
        roleId: "imp",
        responded: true,
      });
      s = must(s, as("st"), { type: "setDead", seat: "s1", isDead: true });
      s = must(s, as("st"), {
        type: "setPronouns",
        seat: "s4",
        pronouns: "they",
      });
      return s;
    };

    it("resets the game's roles but keeps identity fields", () => {
      const s = must(played(), as("st"), { type: "clearRoles" });
      expect(s.grimoire.roles).toEqual({});
      expect(s.grimoire.reminders).toEqual({});
      expect(s.grimoire.nightProgress).toEqual({});
      expect(s.public.seatsById.s1).toMatchObject({
        label: "",
        occupant: "p1",
        isDead: false,
        travellerRole: null,
      });
      expect(s.public.seatsById.s4.pronouns).toBe("they");
    });

    it("clears the bluffs", () => {
      const s = must(played(), as("st"), { type: "clearRoles" });
      expect(s.grimoire.bluffs).toEqual([null, null, null]);
    });

    it("clears public traveller roles too", () => {
      const s0 = played();
      s0.public.seatsById.s2.travellerRole = "bureaucrat";
      const s = must(s0, as("st"), { type: "clearRoles" });
      expect(view(s, "p1").public.seatsById.s2.travellerRole).toBeNull();
    });
  });
});
