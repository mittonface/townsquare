import { describe, it, expect } from "vitest";
import { apply, createGame, view, MAX_SEATS } from "../../engine/index.ts";
import { SYSTEM, as, must, seatedGame } from "./fixtures.ts";

describe("apply", () => {
  it("never mutates the input state and bumps the version", () => {
    const before = seatedGame();
    const snapshot = structuredClone(before);
    const result = apply(before, as("st"), {
      type: "setDead",
      seat: "s1",
      isDead: true,
    });
    expect(result.ok).toBe(true);
    expect(before).toEqual(snapshot);
    if (result.ok) expect(result.state.version).toBe(before.version + 1);
  });

  it("rejects without changing anything", () => {
    const state = seatedGame();
    const result = apply(state, as("p1"), {
      type: "setDead",
      seat: "s1",
      isDead: true,
    });
    expect(result).toEqual({ ok: false, error: "not allowed: setDead" });
  });

  it("is deterministic", () => {
    expect(seatedGame()).toEqual(seatedGame());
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
});

describe("telling players their characters", () => {
  it("copies grimoire roles to each seated player, with overrides", () => {
    let s = seatedGame();
    s = must(s, as("st"), { type: "assignRole", seat: "s1", roleId: "imp" });
    s = must(s, as("st"), { type: "assignRole", seat: "s2", roleId: "drunk" });
    const result = apply(s, as("st"), {
      type: "sendCharacters",
      overrides: { s2: "chef" }, // the Drunk is told they are the Chef
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state.told).toEqual({
      p1: { roleId: "imp" },
      p2: { roleId: "chef" },
      p3: { roleId: null },
    });
    expect(result.effects.filter((e) => e.type === "notify")).toHaveLength(3);
  });

  it("doesn't tell players about later grimoire edits", () => {
    let s = seatedGame();
    s = must(s, as("st"), { type: "assignRole", seat: "s1", roleId: "imp" });
    s = must(s, as("st"), { type: "sendCharacters" });
    s = must(s, as("st"), {
      type: "assignRole",
      seat: "s1",
      roleId: "scarletwoman",
    });
    expect(view(s, "p1").told).toEqual({ p1: { roleId: "imp" } });
  });
});

describe("phase", () => {
  it("counts nights and resets night progress", () => {
    let s = seatedGame();
    s = must(s, as("st"), { type: "setPhase", time: "night" });
    s = must(s, as("st"), { type: "setPhase", time: "day" });
    s = must(s, as("st"), { type: "setPhase", time: "night" });
    expect(s.public.phase).toEqual({ time: "night", number: 2 });
  });
});

describe("voting", () => {
  const nominated = () =>
    must(seatedGame(), as("st"), {
      type: "nominate",
      nominator: "s1",
      nominee: "s2",
    });

  it("lets players vote only for their own seat", () => {
    const s = nominated();
    expect(apply(s, as("p1"), { type: "vote", seat: "s1", value: 1 }).ok).toBe(
      true,
    );
    expect(apply(s, as("p1"), { type: "vote", seat: "s3", value: 1 }).ok).toBe(
      false,
    );
  });

  it("refuses a vote once that seat is locked, except from the storyteller", () => {
    const s = structuredClone(nominated());
    // voting order after nominee s2: s3, s4, s1, s2. Lock up to s4.
    s.public.nomination!.lockedUpTo = 3;
    expect(apply(s, as("p3"), { type: "vote", seat: "s3", value: 1 }).ok).toBe(
      false,
    );
    expect(apply(s, as("p1"), { type: "vote", seat: "s1", value: 1 }).ok).toBe(
      true,
    );
    expect(apply(s, as("st"), { type: "vote", seat: "s3", value: 1 }).ok).toBe(
      true,
    );
  });

  it("allows two votes only for seats that have them", () => {
    const s = nominated();
    expect(apply(s, as("p1"), { type: "vote", seat: "s1", value: 2 }).ok).toBe(
      false,
    );
  });

  it("records the vote in the storyteller's history when it ends", () => {
    let s = nominated();
    s = must(s, as("p1"), { type: "vote", seat: "s1", value: 1 });
    s = must(s, as("st"), { type: "endNomination" });
    expect(s.public.nomination).toBeNull();
    expect(s.grimoire.voteHistory).toEqual([
      { nominator: "s1", nominee: "s2", votes: { s1: 1 }, secret: false },
    ]);
  });
});

describe("storytellers", () => {
  it("promotes a player who accepts, and they leave their seat", () => {
    let s = must(seatedGame(), as("st"), {
      type: "requestPromotion",
      member: "p1",
    });
    const [request] = s.requests;
    expect(
      apply(s, as("p2"), {
        type: "respondToPromotion",
        request: request.id,
        accept: true,
      }).ok,
    ).toBe(false);
    s = must(s, as("p1"), {
      type: "respondToPromotion",
      request: request.id,
      accept: true,
    });
    expect(s.members.p1.kind).toBe("storyteller");
    expect(s.public.seatsById.s1.occupant).toBeNull();
    expect(s.public.seats).toContain("s1"); // the seat stays, empty
    expect(s.requests).toEqual([]);
  });

  it("lets a declined request lapse", () => {
    let s = must(seatedGame(), as("st"), {
      type: "requestPromotion",
      member: "spec",
    });
    s = must(s, as("spec"), {
      type: "respondToPromotion",
      request: s.requests[0].id,
      accept: false,
    });
    expect(s.members.spec.kind).toBe("spectator");
  });

  it("lets storytellers remove each other but not themselves", () => {
    let s = must(seatedGame(), as("st"), {
      type: "requestPromotion",
      member: "spec",
    });
    s = must(s, as("spec"), {
      type: "respondToPromotion",
      request: s.requests[0].id,
      accept: true,
    });
    expect(
      apply(s, as("st"), { type: "removeStoryteller", member: "st" }).ok,
    ).toBe(false);
    s = must(s, as("spec"), { type: "removeStoryteller", member: "st" });
    expect(s.members.st.kind).toBe("spectator");
  });
});
