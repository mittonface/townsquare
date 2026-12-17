import { describe, it, expect } from "vitest";
import { apply, view } from "../../engine/index.ts";
import { storytellerClaimsOpen } from "../../engine/slices/storytellers.ts";
import { SYSTEM, as, must, seatedGame } from "./fixtures.ts";

/** seatedGame() with the storyteller disconnected and claims opened. */
function claimable() {
  let s = must(seatedGame(), SYSTEM, {
    type: "setConnected",
    member: "st",
    connected: false,
  });
  s = must(s, SYSTEM, { type: "openStorytellerClaims" });
  return s;
}

describe("claiming the storyteller role", () => {
  it("can't open claims while a storyteller is connected", () => {
    const r = apply(seatedGame(), SYSTEM, { type: "openStorytellerClaims" });
    expect(r).toEqual({ ok: false, error: "a storyteller is connected" });
  });

  it("can't be claimed until the host opens claims", () => {
    const s = must(seatedGame(), SYSTEM, {
      type: "setConnected",
      member: "st",
      connected: false,
    });
    expect(apply(s, as("p1"), { type: "claimStoryteller" }).ok).toBe(false);
    expect(storytellerClaimsOpen(s.public, Object.values(s.members))).toBe(
      false,
    );
  });

  it("lets a player claim it: they leave their seat and everyone is told", () => {
    const s0 = claimable();
    expect(storytellerClaimsOpen(s0.public, Object.values(s0.members))).toBe(
      true,
    );
    const r = apply(s0, as("p1"), { type: "claimStoryteller" });
    if (!r.ok) throw new Error(r.error);
    const s = r.state;
    expect(s.members.p1.kind).toBe("storyteller");
    expect(s.public.seatsById.s1.occupant).toBeNull();
    expect(s.public.seats).toContain("s1"); // the seat stays, empty
    expect(s.public.claimsOpen).toBe(false);
    expect(s.public.storytellerNotice).toEqual({
      kind: "claimed",
      member: "p1",
      name: "Alice",
      version: s.version,
    });
    expect(r.effects).toEqual([
      {
        type: "storytellerChanged",
        kind: "claimed",
        member: "p1",
        name: "Alice",
      },
    ]);
    // the claimer sees the whole grimoire; everyone sees the notice
    expect(view(s, "p1").grimoire).not.toBeNull();
    expect(view(s, "p2").grimoire).toBeNull();
    expect(view(s, "p2").public.storytellerNotice?.name).toBe("Alice");
  });

  it("lets a spectator claim it", () => {
    const s = must(claimable(), as("spec"), { type: "claimStoryteller" });
    expect(s.members.spec.kind).toBe("storyteller");
    expect(view(s, "p1").members.map((m) => m.id)).toContain("spec");
  });

  it("goes to the first claim only", () => {
    const s = must(claimable(), as("p1"), { type: "claimStoryteller" });
    expect(apply(s, as("p2"), { type: "claimStoryteller" }).ok).toBe(false);
    expect(s.members.p2.kind).toBe("player");
  });

  it("closes as soon as a storyteller is connected again", () => {
    const back = must(claimable(), SYSTEM, {
      type: "setConnected",
      member: "st",
      connected: true,
    });
    // even before the host sends closeStorytellerClaims
    expect(apply(back, as("p1"), { type: "claimStoryteller" }).ok).toBe(false);
    const closed = must(back, SYSTEM, { type: "closeStorytellerClaims" });
    expect(closed.public.claimsOpen).toBe(false);
    expect(apply(closed, SYSTEM, { type: "closeStorytellerClaims" }).ok).toBe(
      false,
    );
  });

  it("is refused to storytellers and strangers", () => {
    const s = claimable();
    expect(apply(s, as("st"), { type: "claimStoryteller" }).ok).toBe(false);
    expect(apply(s, as("nobody"), { type: "claimStoryteller" }).ok).toBe(false);
  });

  it("drops the claimer's pending promotion request", () => {
    let s = must(seatedGame(), as("st"), {
      type: "requestPromotion",
      member: "p2",
    });
    s = must(s, SYSTEM, {
      type: "setConnected",
      member: "st",
      connected: false,
    });
    s = must(s, SYSTEM, { type: "openStorytellerClaims" });
    s = must(s, as("p2"), { type: "claimStoryteller" });
    expect(s.requests).toEqual([]);
  });

  it("forgets the notice when that storyteller steps down", () => {
    let s = must(claimable(), as("spec"), { type: "claimStoryteller" });
    s = must(s, as("spec"), { type: "stepDown" });
    expect(s.public.storytellerNotice).toBeNull();
    // the spectator is invisible to players again
    expect(JSON.stringify(view(s, "p1"))).not.toContain('"spec"');
  });
});

describe("promotion notices", () => {
  it("tells everyone who was promoted", () => {
    let s = must(seatedGame(), as("st"), {
      type: "requestPromotion",
      member: "p2",
    });
    const r = apply(s, as("p2"), {
      type: "respondToPromotion",
      request: s.requests[0].id,
      accept: true,
    });
    if (!r.ok) throw new Error(r.error);
    s = r.state;
    expect(s.public.storytellerNotice).toMatchObject({
      kind: "promoted",
      member: "p2",
      name: "Bob",
    });
    expect(r.effects[0]).toMatchObject({ type: "storytellerChanged" });
  });

  it("shows a promotion request to a spectator only to them", () => {
    const s = must(seatedGame(), as("st"), {
      type: "requestPromotion",
      member: "spec",
    });
    expect(view(s, "spec").requests).toHaveLength(1);
    for (const p of ["p1", "p2", "p3"]) {
      expect(JSON.stringify(view(s, p))).not.toContain('"spec"');
    }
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

describe("a demoted storyteller (#162)", () => {
  /** A second storyteller "p1" (promoted), so "st" can be demoted. */
  const twoStorytellers = () => {
    let s = must(seatedGame(), as("st"), {
      type: "requestPromotion",
      member: "p1",
    });
    s = must(s, as("p1"), {
      type: "respondToPromotion",
      request: s.requests[0].id,
      accept: true,
    });
    return must(s, as("st"), { type: "enterRoom", room: "tower" });
  };

  it("returns from a public room to the town square when removed", () => {
    const s = must(twoStorytellers(), as("p1"), {
      type: "removeStoryteller",
      member: "st",
    });
    expect(s.members.st.kind).toBe("spectator");
    expect(s.roomOccupants).toEqual({});
    expect(view(s, "st").roomOccupants).toEqual({});
  });

  it("returns from a public room to the town square when stepping down", () => {
    const s = must(twoStorytellers(), as("st"), { type: "stepDown" });
    expect(s.roomOccupants).toEqual({});
  });
});
