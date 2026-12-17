import { describe, expect, it } from "vitest";
import { view as viewOf } from "../../../engine/index.ts";
import { invitable, places, viewNightNumbers } from "@/game";
import { memoByView } from "@/game/memo";
import { as, must, seatedGame } from "../../helpers/game.ts";

// Each seat asks these of the same view; every new view asks again (#168).
describe("whole-game queries are answered once per view (#168)", () => {
  const state = must(seatedGame(), as("st"), {
    type: "assignRole",
    seat: "s1",
    roleId: "imp",
  });
  const storyteller = viewOf(state, "st");

  it("returns the same answer for the same view", () => {
    for (const query of [viewNightNumbers, invitable, places]) {
      expect(query(storyteller)).toBe(query(storyteller));
    }
    expect(viewNightNumbers(storyteller).imp).toBeTruthy();
  });

  it("asks again for a new view", () => {
    const next = viewOf(state, "st");
    expect(places(next)).not.toBe(places(storyteller));
    expect(places(next)).toEqual(places(storyteller));
  });

  it("memoByView runs the query once per view object", () => {
    let calls = 0;
    const count = memoByView((v: { n: number }) => (calls++, v.n * 2));
    const a = { n: 1 };
    expect(count(a)).toBe(2);
    expect(count(a)).toBe(2);
    expect(count({ n: 1 })).toBe(2);
    expect(calls).toBe(2);
  });
});
