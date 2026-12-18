import { describe, it, expect } from "vitest";
import {
  apply,
  checkInvariants,
  createGame,
  MAX_SEATS,
  seatDisplayName,
} from "../../engine/index.ts";
import { SYSTEM, as, must, seatedGame } from "./fixtures.ts";

describe("seats", () => {
  it("adds a labelled seat in one step", () => {
    let s = must(seatedGame(), as("st"), { type: "addSeat", label: " Eve " });
    expect(s.public.seats).toEqual(["s1", "s2", "s3", "s4", "s5"]);
    expect(s.public.seatsById.s5.label).toBe("Eve");
    s = must(s, as("st"), { type: "addSeat" });
    expect(s.public.seatsById.s6.label).toBe("");
  });

  describe("removeSeat", () => {
    const st = as("st");

    it("removes an empty seat, but an occupied one only with unseat", () => {
      let s = must(seatedGame(), st, { type: "removeSeat", seat: "s4" });
      expect(s.public.seats).toEqual(["s1", "s2", "s3"]);
      const refused = apply(s, st, { type: "removeSeat", seat: "s1" });
      expect(refused).toMatchObject({ ok: false, error: /occupied/ });
      expect(
        apply(s, st, { type: "removeSeat", seat: "s1", unseat: false }).ok,
      ).toBe(false);
      s = must(s, st, { type: "removeSeat", seat: "s1", unseat: true });
      expect(s.public.seats).toEqual(["s2", "s3"]);
      // the player stays in the game, unseated, and can claim another seat
      expect(s.members.p1.kind).toBe("player");
      s = must(s, st, { type: "addSeat" });
      s = must(s, as("p1"), { type: "claimSeat", seat: "s5" });
      expect(s.public.seatsById.s5.occupant).toBe("p1");
    });

    it("forgets the seat everywhere: grimoire, marked seat, notebooks", () => {
      let s = seatedGame();
      s = must(s, st, { type: "assignRole", seat: "s2", roleId: "imp" });
      s = must(s, st, {
        type: "addReminder",
        seat: "s2",
        reminder: { roleId: "imp", text: "Dead" },
      });
      s = must(s, st, {
        type: "setNightResponded",
        seat: "s2",
        roleId: "imp",
        responded: true,
      });
      s = must(s, st, { type: "markSeat", seat: "s2" });
      s = must(s, as("p1"), {
        type: "saveNotebook",
        notebook: {
          roles: { s2: "imp", s3: "monk" },
          reminders: { s2: [{ roleId: "custom", text: "?" }] },
          alignments: { s2: 2 },
          notes: "hm",
        },
      });
      s = must(s, st, { type: "removeSeat", seat: "s2", unseat: true });
      expect(s.grimoire.roles.s2).toBeUndefined();
      expect(s.grimoire.reminders.s2).toBeUndefined();
      expect(s.grimoire.nightProgress.s2).toBeUndefined();
      expect(s.public.markedSeat).toBeNull();
      expect(s.notebooks.p1).toEqual({
        roles: { s3: "monk" },
        reminders: {},
        alignments: {},
        notes: "hm",
      });
      expect(checkInvariants(s)).toEqual([]);
    });

    it("refuses during a vote", () => {
      const s = must(seatedGame(), st, {
        type: "nominate",
        nominator: "s1",
        nominee: "s2",
      });
      expect(apply(s, st, { type: "removeSeat", seat: "s4" }).ok).toBe(false);
    });
  });

  describe("removeEmptySeat", () => {
    const st = as("st");

    it("removes the last empty seat, wherever it is", () => {
      let s = must(seatedGame(), st, { type: "addSeats", count: 2 }); // s5, s6
      s = must(s, as("p1"), { type: "claimSeat", seat: "s6" }); // s1 empties
      s = must(s, st, { type: "removeEmptySeat" });
      expect(s.public.seats).toEqual(["s1", "s2", "s3", "s4", "s6"]);
      s = must(s, st, { type: "removeEmptySeat" });
      expect(s.public.seats).toEqual(["s1", "s2", "s3", "s6"]);
      s = must(s, st, { type: "removeEmptySeat" });
      expect(s.public.seats).toEqual(["s2", "s3", "s6"]);
      expect(apply(s, st, { type: "removeEmptySeat" })).toMatchObject({
        ok: false,
        error: /no empty seat/,
      });
    });

    it("skips seats with grimoire data or a Traveller", () => {
      let s = must(seatedGame(), st, { type: "addSeat" }); // s5
      s = must(s, st, { type: "assignRole", seat: "s5", roleId: "imp" });
      s = must(s, st, {
        type: "addReminder",
        seat: "s4",
        reminder: { roleId: "custom", text: "x" },
      });
      expect(apply(s, st, { type: "removeEmptySeat" }).ok).toBe(false);
    });

    it("refuses during a vote", () => {
      const s = must(seatedGame(), st, {
        type: "nominate",
        nominator: "s1",
        nominee: "s2",
      });
      expect(apply(s, st, { type: "removeEmptySeat" }).ok).toBe(false);
    });
  });

  it("clearSeats also clears players' guesses about seats", () => {
    let s = must(seatedGame(), as("p1"), {
      type: "saveNotebook",
      notebook: {
        roles: { s2: "imp" },
        reminders: {},
        alignments: { s2: 2 },
        notes: "kept",
      },
    });
    s = must(s, as("st"), { type: "clearSeats" });
    expect(s.notebooks.p1).toEqual({
      roles: {},
      reminders: {},
      alignments: {},
      notes: "kept",
    });
  });

  it("unseat frees a claimed seat; the member stays", () => {
    let s = must(seatedGame(), as("st"), { type: "unseat", seat: "s1" });
    expect(s.public.seatsById.s1.occupant).toBeNull();
    expect(s.members.p1).toBeDefined();
    // an empty seat is fine; an unknown one isn't
    s = must(s, as("st"), { type: "unseat", seat: "s1" });
    expect(apply(s, as("st"), { type: "unseat", seat: "s9" }).ok).toBe(false);
    // the player can sit down again
    s = must(s, as("p1"), { type: "claimSeat", seat: "s1" });
    expect(s.public.seatsById.s1.occupant).toBe("p1");
  });

  it("lowerHands lowers every hand", () => {
    let s = seatedGame();
    s = must(s, as("p1"), { type: "raiseHand", seat: "s1", raised: true });
    s = must(s, as("p2"), { type: "raiseHand", seat: "s2", raised: true });
    s = must(s, as("st"), { type: "lowerHands" });
    expect(
      Object.values(s.public.seatsById).some((seat) => seat.handRaised),
    ).toBe(false);
  });

  it("clearSeats also resets the bluffs", () => {
    let s = must(seatedGame(), as("st"), {
      type: "setBluff",
      index: 1,
      roleId: "chef",
    });
    s = must(s, as("st"), { type: "clearSeats" });
    expect(s.grimoire.bluffs).toEqual([null, null, null]);
  });

  it("turning a seat's second vote off turns a ballot of 2 into 1", () => {
    let s = seatedGame();
    s = must(s, as("st"), {
      type: "setTwoVotes",
      seat: "s1",
      hasTwoVotes: true,
    });
    s = must(s, as("st"), { type: "nominate", nominator: "s1", nominee: "s2" });
    s = must(s, as("p1"), { type: "vote", seat: "s1", value: 2 });
    s = must(s, as("st"), {
      type: "setTwoVotes",
      seat: "s1",
      hasTwoVotes: false,
    });
    expect(s.ballots.votes.s1).toBe(1);
  });

  it("assigns stable seat ids that survive removing other seats", () => {
    let s = seatedGame();
    expect(s.public.seats).toEqual(["s1", "s2", "s3", "s4"]);
    s = must(s, as("st"), { type: "removeSeat", seat: "s2", unseat: true });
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

  it("shows the occupant's name, else the label, else nothing", () => {
    let s = seatedGame();
    expect(seatDisplayName(s, "s1")).toBe("Alice");
    expect(seatDisplayName(s, "s4")).toBe("Dan"); // empty but labelled
    s = must(s, as("st"), { type: "addSeat" });
    expect(seatDisplayName(s, "s5")).toBe("");
    expect(seatDisplayName(s, "nope")).toBe("");
  });

  it("keeps a seat's label when a member claims it, but shows the member's name", () => {
    let s = seatedGame();
    s = must(s, as("st"), {
      type: "setSeatLabel",
      seat: "s4",
      label: " Gran ",
    });
    expect(s.public.seatsById.s4.label).toBe("Gran");
    s = must(s, as("p1"), { type: "claimSeat", seat: "s4" });
    expect(s.public.seatsById.s4.label).toBe("Gran");
    expect(seatDisplayName(s, "s4")).toBe("Alice");
    // leaving shows the label again
    s = must(s, as("p1"), { type: "claimSeat", seat: null });
    expect(seatDisplayName(s, "s4")).toBe("Gran");
    // the label is the storyteller's
    expect(
      apply(s, as("p1"), { type: "setSeatLabel", seat: "s1", label: "x" }).ok,
    ).toBe(false);
  });

  it("lets players take any empty seat, not a taken one", () => {
    let s = must(seatedGame(), as("st"), { type: "addSeat" });
    s = must(s, as("p1"), { type: "claimSeat", seat: "s5" });
    expect(s.public.seatsById.s5.occupant).toBe("p1");
    expect(apply(s, as("p2"), { type: "claimSeat", seat: "s5" }).ok).toBe(
      false,
    );
  });

  it("adds empty unnamed seats quickly, up to the cap", () => {
    let s = must(createGame(), SYSTEM, {
      type: "addMember",
      member: { id: "st", kind: "storyteller", name: "ST" },
    });
    s = must(s, as("st"), { type: "addSeats", count: 7 });
    expect(s.public.seats).toHaveLength(7);
    expect(s.public.seatsById.s1).toMatchObject({ label: "", occupant: null });
    for (const count of [0, -1, 1.5, NaN]) {
      expect(apply(s, as("st"), { type: "addSeats", count }).ok).toBe(false);
    }
    expect(
      apply(s, as("st"), { type: "addSeats", count: MAX_SEATS - 6 }).ok,
    ).toBe(false);
    s = must(s, as("st"), { type: "addSeats", count: MAX_SEATS - 7 });
    expect(s.public.seats).toHaveLength(MAX_SEATS);
  });

  describe("setSeatCount", () => {
    const st = as("st");

    it("adds empty seats at the end", () => {
      let s = must(seatedGame(), st, { type: "setSeatCount", count: 6 });
      expect(s.public.seats).toEqual(["s1", "s2", "s3", "s4", "s5", "s6"]);
      s = must(s, st, { type: "setSeatCount", count: 6 });
      expect(s.public.seats).toHaveLength(6);
      expect(
        apply(s, st, { type: "setSeatCount", count: MAX_SEATS + 1 }).ok,
      ).toBe(false);
      expect(apply(s, st, { type: "setSeatCount", count: -1 }).ok).toBe(false);
      expect(apply(s, st, { type: "setSeatCount", count: 2.5 }).ok).toBe(false);
    });

    it("removes empty seats from the end", () => {
      let s = must(seatedGame(), st, { type: "setSeatCount", count: 7 });
      s = must(s, st, { type: "setSeatCount", count: 3 });
      expect(s.public.seats).toEqual(["s1", "s2", "s3"]);
      expect(s.public.seatsById.s4).toBeUndefined();
    });

    it("refuses to remove an occupied seat", () => {
      const s = seatedGame();
      expect(apply(s, st, { type: "setSeatCount", count: 2 }).ok).toBe(false);
    });

    it("refuses to remove a seat with grimoire data", () => {
      const s = must(seatedGame(), st, {
        type: "assignRole",
        seat: "s4",
        roleId: "imp",
      });
      expect(apply(s, st, { type: "setSeatCount", count: 3 }).ok).toBe(false);
      const r = must(seatedGame(), st, {
        type: "addReminder",
        seat: "s4",
        reminder: { roleId: "custom", text: "x" },
      });
      expect(apply(r, st, { type: "setSeatCount", count: 3 }).ok).toBe(false);
    });

    it("refuses to remove seats during a vote, but may still add", () => {
      let s = must(seatedGame(), st, { type: "setSeatCount", count: 5 });
      s = must(s, st, { type: "nominate", nominator: "s1", nominee: "s2" });
      expect(apply(s, st, { type: "setSeatCount", count: 4 }).ok).toBe(false);
    });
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

  it("lets the storyteller set any seat's pronouns (#307: pending whether occupied seats keep this)", () => {
    let s = seatedGame();
    s = must(s, as("st"), { type: "setPronouns", seat: "s4", pronouns: "he" });
    s = must(s, as("st"), { type: "setPronouns", seat: "s2", pronouns: "xe" });
    expect(s.public.seatsById.s4.pronouns).toBe("he");
    expect(s.public.seatsById.s2.pronouns).toBe("xe");
    expect(
      apply(s, as("spec"), { type: "setPronouns", seat: "s4", pronouns: "x" })
        .ok,
    ).toBe(false);
  });

  describe("a seat's pronouns leave with its occupant (#307)", () => {
    const withPronouns = () =>
      must(seatedGame(), as("p1"), {
        type: "setPronouns",
        seat: "s1",
        pronouns: "she/her",
      });

    it("when they leave or move seats", () => {
      let s = must(withPronouns(), as("p1"), { type: "claimSeat", seat: null });
      expect(s.public.seatsById.s1.pronouns).toBe("");
      s = withPronouns();
      s = must(s, as("st"), { type: "addSeat", label: "" });
      const fresh = s.public.seats.at(-1)!;
      s = must(s, as("p1"), { type: "claimSeat", seat: fresh });
      expect(s.public.seatsById.s1.pronouns).toBe("");
      expect(s.public.seatsById[fresh].pronouns).toBe("");
      // claiming the seat you're in already changes nothing
      s = must(withPronouns(), as("p1"), { type: "claimSeat", seat: "s1" });
      expect(s.public.seatsById.s1.pronouns).toBe("she/her");
    });

    it("when the storyteller unseats them, or they're removed", () => {
      let s = must(withPronouns(), as("st"), { type: "unseat", seat: "s1" });
      expect(s.public.seatsById.s1.pronouns).toBe("");
      s = must(withPronouns(), SYSTEM, { type: "removeMember", member: "p1" });
      expect(s.public.seatsById.s1.pronouns).toBe("");
      expect(checkInvariants(s)).toEqual([]);
    });

    it("but an empty seat keeps the storyteller's note when unseated", () => {
      let s = must(seatedGame(), as("st"), {
        type: "setPronouns",
        seat: "s4",
        pronouns: "they",
      });
      s = must(s, as("st"), { type: "unseat", seat: "s4" });
      expect(s.public.seatsById.s4.pronouns).toBe("they");
    });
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
      s = must(s, as("st"), { type: "addSeat" });
    expect(apply(s, as("st"), { type: "addSeat" }).ok).toBe(false);
  });
});

describe("clearSeats during a nomination (#162)", () => {
  it("cancels the host's vote clock", () => {
    let s = must(seatedGame(), as("st"), {
      type: "nominate",
      nominator: "s1",
      nominee: "s2",
    });
    s = must(s, as("st"), { type: "startVote", countdown: false });
    const result = apply(s, as("st"), { type: "clearSeats" });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state.public.nomination).toBeNull();
    expect(result.effects).toContainEqual({
      type: "voteClock",
      action: "cancel",
    });
  });

  it("sends no cancel when no vote is open", () => {
    const result = apply(seatedGame(), as("st"), { type: "clearSeats" });
    expect(result.ok && result.effects).toEqual([]);
  });
});
