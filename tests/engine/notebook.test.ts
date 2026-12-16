import { describe, it, expect } from "vitest";
import { view } from "../../engine/index.ts";
import type { Notebook } from "../../engine/index.ts";
import { as, must, seatedGame } from "./fixtures.ts";

describe("notebooks", () => {
  it("keep a player's alignment guesses and bluff slots, for them only", () => {
    const notebook: Notebook = {
      roles: { s2: "imp" },
      reminders: {},
      notes: "",
      alignments: { s2: 2, s3: 1 },
      bluffs: ["chef", "drunk"],
    };
    const s = must(seatedGame(), as("p1"), { type: "saveNotebook", notebook });
    expect(view(s, "p1").notebook).toEqual(notebook);
    expect(view(s, "p2").notebook).toBeNull();
    expect(view(s, "st").notebook).toBeNull();
  });

  it("still accept notebooks without them", () => {
    const notebook: Notebook = { roles: {}, reminders: {}, notes: "x" };
    const s = must(seatedGame(), as("p1"), { type: "saveNotebook", notebook });
    expect(s.notebooks.p1).toEqual(notebook);
  });
});
