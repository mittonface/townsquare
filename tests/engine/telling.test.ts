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

  it("reports the characters sent for analytics, as the old client did", () => {
    let s = seatedGame();
    s = must(s, as("st"), { type: "assignRole", seat: "s1", roleId: "imp" });
    const result = apply(s, as("st"), { type: "sendCharacters" });
    expect(
      result.ok && result.effects.filter((e) => e.type === "analytics"),
    ).toEqual([
      {
        type: "analytics",
        event: "send_roles",
        params: { edition: "tb", player_count: 4 },
      },
      {
        type: "analytics",
        event: "send_role",
        params: { edition: "tb", player_count: 4, role: "imp" },
      },
      {
        type: "analytics",
        event: "send_role_imp",
        params: { edition: "tb", player_count: 4 },
      },
    ]);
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

describe("telling one player or clearing", () => {
  it("tells a single seated player and notifies them", () => {
    const s = seatedGame();
    const result = apply(s, as("st"), {
      type: "tellPlayer",
      member: "p2",
      roleId: "chef",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.state.told).toEqual({ p2: { roleId: "chef" } });
    expect(result.effects).toEqual([
      { type: "notify", to: "p2", reason: "characterSent" },
    ]);
  });

  it("refuses unseated or unknown members", () => {
    const s = seatedGame();
    for (const member of ["spec", "nobody"]) {
      expect(
        apply(s, as("st"), { type: "tellPlayer", member, roleId: "chef" }).ok,
      ).toBe(false);
    }
  });

  it("clears everything players were told", () => {
    let s = must(seatedGame(), as("st"), { type: "sendCharacters" });
    s = must(s, as("st"), { type: "clearTold" });
    expect(s.told).toEqual({});
    expect(view(s, "p1").told).toEqual({});
  });
});
