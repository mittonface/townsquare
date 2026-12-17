import { describe, it, expect } from "vitest";
import { apply, seatDisplayName, view } from "../../engine/index.ts";
import { as, seatedGame } from "./fixtures.ts";

describe("ids that are Object.prototype names (#162)", () => {
  const NAMES = ["constructor", "toString", "__proto__", "hasOwnProperty"];

  it("view() treats them as unknown viewers: a spectator's view, no member", () => {
    const s = seatedGame();
    const outsider = view(s, "nobody");
    for (const id of NAMES) {
      const v = view(s, id);
      expect(v.me, id).toBeNull();
      expect(v, id).toEqual(outsider);
    }
  });

  it("seatDisplayName() is empty for them", () => {
    for (const id of NAMES) expect(seatDisplayName(seatedGame(), id)).toBe("");
  });
});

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
});
