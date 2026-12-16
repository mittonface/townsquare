import { describe, it, expect } from "vitest";
import { apply, createGame, MAX_SEATS } from "../../engine/index.ts";
import { SYSTEM, as, must, seatedGame } from "./fixtures.ts";

describe("seats", () => {
  it("assigns stable seat ids that survive removing other seats", () => {
    let s = seatedGame();
    expect(s.public.seats).toEqual(["s1", "s2", "s3", "s4"]);
    s = must(s, as("st"), { type: "removeSeat", seat: "s2" });
    expect(s.public.seats).toEqual(["s1", "s3", "s4"]);
    expect(s.public.seatsById.s3.occupant).toBe("p3");
  });

  it("lets a player move seats and refuses taken ones", () => {
    let s = seatedGame();
    expect(apply(s, as("p1"), { type: "claimSeat", seat: "s2" }).ok).toBe(
      false,
    );
    s = must(s, as("p1"), { type: "claimSeat", seat: "s4" });
    expect(s.public.seatsById.s1.occupant).toBeNull();
    expect(s.public.seatsById.s4.occupant).toBe("p1");
    s = must(s, as("p1"), { type: "claimSeat", seat: null });
    expect(s.public.seatsById.s4.occupant).toBeNull();
  });

  it("lets players rename only their own seat, and only if self-naming is on", () => {
    let s = seatedGame();
    s = must(s, as("p1"), { type: "renameSeat", seat: "s1", name: "  Ally " });
    expect(s.public.seatsById.s1.name).toBe("Ally");
    expect(
      apply(s, as("p1"), { type: "renameSeat", seat: "s2", name: "x" }).ok,
    ).toBe(false);
    s = must(s, as("st"), {
      type: "setSetting",
      key: "allowSelfNaming",
      value: false,
    });
    expect(
      apply(s, as("p1"), { type: "renameSeat", seat: "s1", name: "x" }).ok,
    ).toBe(false);
  });

  it("moves a seat to a position (like players/move)", () => {
    let s = seatedGame();
    s = must(s, as("st"), { type: "moveSeat", seat: "s1", toIndex: 2 });
    expect(s.public.seats).toEqual(["s2", "s3", "s1", "s4"]);
    s = must(s, as("st"), { type: "moveSeat", seat: "s4", toIndex: 0 });
    expect(s.public.seats).toEqual(["s4", "s2", "s3", "s1"]);
    expect(
      apply(s, as("st"), { type: "moveSeat", seat: "s1", toIndex: 4 }).ok,
    ).toBe(false);
    expect(
      apply(s, as("st"), { type: "moveSeat", seat: "s9", toIndex: 0 }).ok,
    ).toBe(false);
  });

  it("swaps two seats, players staying in their seats", () => {
    let s = seatedGame();
    s = must(s, as("st"), { type: "swapSeats", a: "s1", b: "s3" });
    expect(s.public.seats).toEqual(["s3", "s2", "s1", "s4"]);
    expect(s.public.seatsById.s1.occupant).toBe("p1");
  });

  it("applies a host-supplied order only if it is a permutation", () => {
    const s = seatedGame();
    const order = ["s4", "s3", "s2", "s1"];
    const ok = must(s, as("st"), { type: "randomizeSeats", order });
    expect(ok.public.seats).toEqual(order);
    for (const bad of [
      ["s1", "s2", "s3"],
      ["s1", "s1", "s2", "s3"],
      ["s1", "s2", "s3", "s9"],
      ["s1", "s2", "s3", "s4", "s4"],
    ]) {
      expect(
        apply(s, as("st"), { type: "randomizeSeats", order: bad }).ok,
      ).toBe(false);
    }
  });

  it("refuses to reorder while a nomination is open", () => {
    const s = must(seatedGame(), as("st"), {
      type: "nominate",
      nominator: "s1",
      nominee: "s2",
    });
    expect(
      apply(s, as("st"), { type: "moveSeat", seat: "s1", toIndex: 1 }).ok,
    ).toBe(false);
    expect(apply(s, as("st"), { type: "swapSeats", a: "s1", b: "s2" }).ok).toBe(
      false,
    );
    expect(
      apply(s, as("st"), {
        type: "randomizeSeats",
        order: ["s4", "s3", "s2", "s1"],
      }).ok,
    ).toBe(false);
  });

  it("clears all seats and everything attached to them", () => {
    let s = seatedGame();
    s = must(s, as("st"), { type: "assignRole", seat: "s1", roleId: "imp" });
    s = must(s, as("st"), { type: "sendCharacters" });
    s = must(s, as("st"), { type: "markSeat", seat: "s2" });
    s = must(s, as("st"), { type: "nominate", nominator: "s1", nominee: "s2" });
    s = must(s, as("st"), { type: "vote", seat: "s1", value: 1 });
    s = must(s, as("st"), { type: "clearSeats" });
    expect(s.public.seats).toEqual([]);
    expect(s.public.seatsById).toEqual({});
    expect(s.public.markedSeat).toBeNull();
    expect(s.public.nomination).toBeNull();
    expect(s.ballots.votes).toEqual({});
    expect(s.grimoire.roles).toEqual({});
    expect(s.told).toEqual({});
    expect(Object.keys(s.members)).toContain("p1");
  });

  it("lets a player set only their own pronouns", () => {
    let s = seatedGame();
    s = must(s, as("p1"), {
      type: "setPronouns",
      seat: "s1",
      pronouns: " she/her ",
    });
    expect(s.public.seatsById.s1.pronouns).toBe("she/her");
    expect(
      apply(s, as("p1"), { type: "setPronouns", seat: "s2", pronouns: "x" }).ok,
    ).toBe(false);
  });

  it("sets ghost vote, two votes and the marked seat", () => {
    let s = seatedGame();
    s = must(s, as("st"), { type: "setGhostVoteUsed", seat: "s1", used: true });
    s = must(s, as("st"), {
      type: "setTwoVotes",
      seat: "s2",
      hasTwoVotes: true,
    });
    s = must(s, as("st"), { type: "markSeat", seat: "s3" });
    expect(s.public.seatsById.s1.ghostVoteUsed).toBe(true);
    expect(s.public.seatsById.s2.hasTwoVotes).toBe(true);
    expect(s.public.markedSeat).toBe("s3");
    s = must(s, as("st"), { type: "markSeat", seat: null });
    expect(s.public.markedSeat).toBeNull();
    expect(apply(s, as("st"), { type: "markSeat", seat: "s9" }).ok).toBe(false);
  });

  it("caps the number of seats", () => {
    let s = must(createGame(), SYSTEM, {
      type: "addMember",
      member: { id: "st", kind: "storyteller", name: "ST" },
    });
    for (let i = 0; i < MAX_SEATS; i++)
      s = must(s, as("st"), { type: "addSeat", name: `P${i}` });
    expect(apply(s, as("st"), { type: "addSeat", name: "extra" }).ok).toBe(
      false,
    );
  });
});
