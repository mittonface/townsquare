import { describe, it, expect } from "vitest";
import { apply, view } from "../../engine/index.ts";
import { as, must, seatedGame } from "./fixtures.ts";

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
