import { describe, it, expect } from "vitest";
import { as, must, seatedGame } from "./fixtures.ts";

describe("phase", () => {
  it("counts nights and resets night progress", () => {
    let s = seatedGame();
    s = must(s, as("st"), { type: "setPhase", time: "night" });
    s = must(s, as("st"), { type: "setPhase", time: "day" });
    s = must(s, as("st"), { type: "setPhase", time: "night" });
    expect(s.public.phase).toEqual({ time: "night", number: 2 });
  });
});
