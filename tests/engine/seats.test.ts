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
