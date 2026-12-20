import { describe, expect, it } from "vitest";
import { view } from "../../../engine/index.ts";
import type { GameState } from "../../../engine/index.ts";
import { WRAITH_MODES } from "../../../engine/wraith.ts";
import {
  caughtWakes,
  keptWraithLog,
  myWraithMode,
  rememberWraithLog,
  seatIsWraith,
  seatWraithMode,
  WRAITH_MODE_CHOICES,
  wraithCatchChance,
  wraithLog,
  wraithNote,
} from "../../../src/game/wraith.ts";
import { as, must, seatedGame } from "../../engine/fixtures.ts";

const st = as("st");

/**
 * Alice (p1) is the Wraith at night with the catch chance at 100%: she
 * peeks at Bob's wake, then watches Cara's with open eyes, and Cara
 * answers.
 */
function game(): GameState {
  let s = must(seatedGame(), st, {
    type: "assignRole",
    seat: "s1",
    roleId: "wraith",
  });
  s = must(s, st, { type: "setPhase", time: "night" });
  s = must(s, st, { type: "setWraithCatchChance", chance: 100 });
  s = must(s, as("p1"), { type: "setWraithMode", mode: "peek" });
  s = must(s, st, {
    type: "sendWake",
    seats: ["s2"],
    message: [{ kind: "card", card: "useAbility" }],
    seed: 1,
  });
  s = must(s, as("p1"), { type: "setWraithMode", mode: "open" });
  s = must(s, st, {
    type: "sendWake",
    seats: ["s3"],
    message: [{ kind: "text", text: "You learn a 2" }],
    seed: 1,
  });
  return must(s, as("p3"), {
    type: "answerWake",
    id: s.wakes[1].id,
    answer: [{ kind: "reply", reply: "gotIt" }],
  });
}

describe("the Wraith in the app (#354)", () => {
  it("offers the engine's three modes", () => {
    expect(WRAITH_MODE_CHOICES.map((c) => c.mode)).toEqual([...WRAITH_MODES]);
  });

  it("gives only the Wraith its eyes", () => {
    const s = game();
    expect(myWraithMode(view(s, "p1"))).toBe("open");
    for (const viewer of ["st", "p2", "p3", "spec"]) {
      expect(myWraithMode(view(s, viewer))).toBeNull();
    }
  });

  it("logs what the Wraith saw: who, and what with open eyes", () => {
    const log = wraithLog(view(game(), "p1"));
    expect(log.map((e) => [e.kind, e.text, e.chips.length])).toEqual([
      ["woken", "Night 1: Bob was woken", 0],
      ["woken", "Night 1: Cara was woken", 1],
      ["answered", "Cara answered", 1],
    ]);
    for (const viewer of ["st", "p2", "p3", "spec"]) {
      expect(wraithLog(view(game(), viewer))).toEqual([]);
    }
  });

  it("tells only the caught player", () => {
    const s = game();
    expect(caughtWakes(view(s, "p3"))).toEqual([`${s.wakes[1].id}:p3`]);
    // a peek rolls nothing
    expect(caughtWakes(view(s, "p2"))).toEqual([]);
    expect(caughtWakes(view(s, "p1"))).toEqual([]);
  });

  it("shows storytellers the Wraith's eyes, the chance and each roll", () => {
    const s = game();
    const v = view(s, "st");
    expect(seatIsWraith(v, "s1")).toBe(true);
    expect(seatIsWraith(v, "s2")).toBe(false);
    expect(seatIsWraith(view(s, "p1"), "s1")).toBe(false);
    expect(wraithCatchChance(v)).toBe(100);
    expect(wraithCatchChance(view(s, "p1"))).toBeNull();
    expect(seatWraithMode(v, "s1")).toBe("open");
    expect(wraithNote(v, v.wakes[0])).toBe("Alice (Wraith) peeked");
    expect(wraithNote(v, v.wakes[1])).toMatch(
      /^Alice \(Wraith\) watched: rolled \d+ against 100%, caught$/,
    );
    expect(wraithNote(view(s, "p3"), v.wakes[1])).toBeNull();
  });

  it("keeps the Wraith's Log on this client when the night log is cleared", () => {
    let s = game();
    s = must(s, as("p1"), { type: "setWraithMode", mode: "closed" });
    rememberWraithLog(view(s, "p1"));
    const seen = keptWraithLog(view(s, "p1"));
    expect(seen).toHaveLength(3);
    s = must(s, st, { type: "clearWakes" });
    expect(wraithLog(view(s, "p1"))).toEqual([]);
    rememberWraithLog(view(s, "p1"));
    expect(keptWraithLog(view(s, "p1"))).toEqual(seen);
    // another viewer, or a new game, starts over
    expect(keptWraithLog(view(s, "p2"))).toEqual([]);
    s = must(s, st, { type: "resetGame" });
    expect(keptWraithLog(view(s, "p1"))).toEqual([]);
  });
});
