import { describe, expect, it } from "vitest";
import { view } from "../../../engine/index.ts";
import {
  MAX_WAKE_CHIPS as ENGINE_MAX_CHIPS,
  MAX_WAKE_NUMBER as ENGINE_MAX_NUMBER,
  MAX_WAKE_TEXT as ENGINE_MAX_TEXT,
  WAKE_CARDS,
  WAKE_REPLIES as ENGINE_REPLIES,
} from "../../../engine/slices/wakes.ts";
import {
  canWake,
  chipText,
  INFO_CARDS,
  joinNames,
  MAX_WAKE_CHIPS,
  MAX_WAKE_NUMBER,
  MAX_WAKE_TEXT,
  myOpenWake,
  numberLabel,
  WAKE_REPLIES,
  wakeCharacters,
  wakeLog,
  wakeableSeats,
} from "../../../src/game/wakes.ts";
import { as, must, seatedGame } from "../../engine/fixtures.ts";

const st = as("st");

/** Night 1: p1 and p2 woken together, p2 answered; then p3 on its own. */
function game() {
  let s = must(seatedGame(), st, { type: "setPhase", time: "night" });
  s = must(s, st, {
    type: "sendWake",
    seats: ["s1", "s2"],
    message: [{ kind: "card", card: "yourMinions" }],
  });
  s = must(s, as("p2"), {
    type: "answerWake",
    id: s.wakes[1].id,
    answer: [{ kind: "reply", reply: "gotIt" }],
  });
  s = must(s, st, {
    type: "sendWake",
    seats: ["s3"],
    message: [{ kind: "number", value: 2 }],
  });
  return s;
}

describe("night wakes in the app (#389)", () => {
  it("matches the engine's limits, replies and cards", () => {
    expect(MAX_WAKE_CHIPS).toBe(ENGINE_MAX_CHIPS);
    expect(MAX_WAKE_TEXT).toBe(ENGINE_MAX_TEXT);
    expect(MAX_WAKE_NUMBER).toBe(ENGINE_MAX_NUMBER);
    expect(WAKE_REPLIES.map((r) => r.reply)).toEqual([...ENGINE_REPLIES]);
    expect(INFO_CARDS.map((c) => c.card)).toEqual([...WAKE_CARDS]);
  });

  it("finds the viewer's open wake, only theirs", () => {
    const s = game();
    expect(myOpenWake(view(s, "p1"))?.to).toBe("p1");
    expect(myOpenWake(view(s, "p2"))).toBeNull(); // answered
    expect(myOpenWake(view(s, "p3"))?.content?.message).toEqual([
      { kind: "number", value: 2 },
    ]);
    expect(myOpenWake(view(s, "st"))).toBeNull();
    expect(myOpenWake(view(s, "spec"))).toBeNull();
  });

  it("builds the night log, newest first, one send per message", () => {
    const log = wakeLog(view(game(), "st"));
    expect(log.map((p) => p.label)).toEqual(["Night 1"]);
    expect(
      log[0].sends.map((send) => send.entries.map((e) => [e.name, e.status])),
    ).toEqual([
      [["Cara", "waiting"]],
      [
        ["Alice", "waiting"],
        ["Bob", "answered"],
      ],
    ]);
    expect(log[0].sends.map((s) => s.open)).toEqual([true, true]);
  });

  it("says each chip in words", () => {
    const v = view(game(), "st");
    expect(chipText(v, { kind: "reply", reply: "gotIt" })).toBe("Got it");
    expect(chipText(v, { kind: "number", value: 3 })).toBe("Three");
    expect(chipText(v, { kind: "number", value: 12 })).toBe("12");
    expect(chipText(v, { kind: "seat", seat: "s2" })).toBe("Bob");
    expect(chipText(v, { kind: "seat", seat: "s2", name: "Then-Bob" })).toBe(
      "Then-Bob",
    );
    expect(chipText(v, { kind: "seat", seat: "s4" })).toBe("Dan");
    expect(chipText(v, { kind: "character", role: "imp" })).toBe("Imp");
    expect(chipText(v, { kind: "card", card: "notInPlay" })).toBe(
      "These characters are not in play",
    );
    expect(numberLabel(0)).toBe("Zero");
  });

  it("offers storytellers the seats with a player", () => {
    const s = game();
    expect(wakeableSeats(view(s, "st"))).toEqual(["s1", "s2", "s3"]);
    expect(canWake(view(s, "st"), "s4")).toBe(false);
    expect(canWake(view(s, "p1"), "s2")).toBe(false);
  });

  it("lists the script's characters, or every one", () => {
    const v = view(game(), "st");
    const script = wakeCharacters(v, false).map((r) => r.id);
    expect(script).toContain("imp");
    expect(script).not.toContain("vortox");
    const all = wakeCharacters(v, true).map((r) => r.id);
    expect(all.slice(0, script.length)).toEqual(script);
    expect(all).toContain("vortox");
    expect(new Set(all).size).toBe(all.length);
  });

  it("joins names", () => {
    expect(joinNames([])).toBe("");
    expect(joinNames(["A"])).toBe("A");
    expect(joinNames(["A", "B"])).toBe("A and B");
    expect(joinNames(["A", "B", "C"])).toBe("A, B and C");
  });
});
