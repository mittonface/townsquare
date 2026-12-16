import { describe, it, expect } from "vitest";
import { apply } from "../../engine/index.ts";
import { as, must, seatedGame } from "./fixtures.ts";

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
