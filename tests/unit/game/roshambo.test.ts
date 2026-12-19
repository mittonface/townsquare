import { describe, expect, it } from "vitest";
import { view } from "../../../engine/index.ts";
import {
  canChooseRoshambo,
  canStartRoshambo,
  mySide,
  roundResult,
} from "@/game/roshambo.ts";
import { as, must, seatedGame } from "../../helpers/game.ts";

const st = as("st");
const withPsychopath = () =>
  must(seatedGame(), st, {
    type: "assignRole",
    seat: "s1",
    roleId: "psychopath",
  });

describe("roshambo helpers (#352)", () => {
  it("offers Start roshambo to the storyteller on the Psychopath's seat, by day", () => {
    const state = withPsychopath();
    expect(canStartRoshambo(view(state, "st"), "s1")).toBe(true);
    expect(canStartRoshambo(view(state, "st"), "s2")).toBe(false);
    expect(canStartRoshambo(view(state, "p1"), "s1")).toBe(false);
    const night = must(state, st, { type: "setPhase", time: "night" });
    expect(canStartRoshambo(view(night, "st"), "s1")).toBe(false);
    const nominating = must(state, st, {
      type: "nominate",
      nominator: "s2",
      nominee: "s3",
    });
    expect(canStartRoshambo(view(nominating, "st"), "s1")).toBe(false);
    // an empty seat has nobody to play
    const empty = must(seatedGame(), st, {
      type: "assignRole",
      seat: "s4",
      roleId: "psychopath",
    });
    expect(canStartRoshambo(view(empty, "st"), "s4")).toBe(false);
  });

  it("knows the viewer's side and when they may choose", () => {
    let state = must(withPsychopath(), st, {
      type: "startRoshambo",
      a: "s1",
      b: "s3",
    });
    expect(mySide(view(state, "p1"))).toBe("a");
    expect(mySide(view(state, "p3"))).toBe("b");
    expect(mySide(view(state, "p2"))).toBeNull();
    expect(mySide(view(state, "st"))).toBeNull();
    expect(canChooseRoshambo(view(state, "p1"))).toBe(true);
    expect(canChooseRoshambo(view(state, "st"))).toBe(false);
    state = must(state, as("p1"), { type: "chooseRoshambo", choice: "rock" });
    expect(canChooseRoshambo(view(state, "p1"))).toBe(false);
    expect(canChooseRoshambo(view(state, "p3"))).toBe(true);
    state = must(state, as("p3"), { type: "chooseRoshambo", choice: "paper" });
    const v = view(state, "p2");
    expect(roundResult(v, v.public.roshambo!)).toBe("Cara wins!");
    expect(canChooseRoshambo(view(state, "p1"))).toBe(false);
  });
});
