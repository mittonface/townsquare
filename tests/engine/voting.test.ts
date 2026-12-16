import { describe, it, expect } from "vitest";
import { apply } from "../../engine/index.ts";
import { as, must, seatedGame } from "./fixtures.ts";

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
