import { describe, expect, it } from "vitest";
import { createGame, view } from "../../../engine/index.ts";
import { availableNpcs, shuffled, splitScript } from "../../../src/game";
import { as, must, seatedGame } from "../../helpers/game.ts";

describe("availableNpcs", () => {
  it("lists Fabled and Loric not in play, optionally by type", () => {
    const state = must(seatedGame(), as("st"), {
      type: "addNpc",
      roleId: "bootlegger",
    });
    const v = view(state, "st");
    const all = availableNpcs(v).map((r) => r.id);
    expect(all).toContain("doomsayer");
    expect(all).toContain("djinn");
    expect(all).not.toContain("bootlegger");
    expect(availableNpcs(v, "fabled").every((r) => r.team === "fabled")).toBe(
      true,
    );
    expect(availableNpcs(v, "loric").every((r) => r.team === "loric")).toBe(
      true,
    );
  });

  it("includes the custom script's own, until they're in play", () => {
    const state = must(
      createGame(),
      { kind: "system" },
      {
        type: "addMember",
        member: { id: "st", kind: "storyteller", name: "ST" },
      },
    );
    const loaded = must(state, as("st"), {
      type: "loadScript",
      roles: [
        "chef",
        { id: "oddity", name: "Oddity", team: "fabled", ability: "Odd." },
      ],
      meta: {},
    });
    // custom Fabled go in play on load
    expect(
      availableNpcs(view(loaded, "st"), "fabled").map((r) => r.id),
    ).not.toContain("oddity");
    const removed = must(loaded, as("st"), {
      type: "removeNpc",
      roleId: "oddity",
    });
    expect(
      availableNpcs(view(removed, "st"), "fabled").map((r) => r.id),
    ).toContain("oddity");
  });
});

describe("splitScript", () => {
  it("splits the _meta entry from the characters", () => {
    expect(
      splitScript([{ id: "_meta", name: "X" }, "chef", { id: "a" }]),
    ).toEqual({
      roles: ["chef", { id: "a" }],
      meta: { id: "_meta", name: "X" },
    });
  });

  it("rejects anything but a list", () => {
    expect(splitScript({ id: "chef" })).toBeUndefined();
    expect(splitScript("chef")).toBeUndefined();
  });
});

describe("shuffled", () => {
  it("returns a permutation and leaves the input alone", () => {
    const input = [1, 2, 3, 4, 5];
    const out = shuffled(input, () => 0.5);
    expect([...out].sort()).toEqual(input);
    expect(input).toEqual([1, 2, 3, 4, 5]);
  });

  it("is deterministic for a given random source", () => {
    const seq = () => {
      let i = 0;
      return () => [0.1, 0.9, 0.4, 0.7][i++ % 4];
    };
    expect(shuffled([1, 2, 3, 4, 5], seq())).toEqual(
      shuffled([1, 2, 3, 4, 5], seq()),
    );
  });
});
