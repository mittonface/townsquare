import { describe, expect, it } from "vitest";
import {
  durationFromInput,
  formatCountdown,
  presetLabel,
  timerStatus,
  TIMES_UP_SHOWN_MS,
} from "@/game/timer.ts";

const timer = { startedAt: 1_000, durationMs: 60_000, endsAt: 61_000 };

describe("timerStatus (#245)", () => {
  it("counts down to the end on the server's clock", () => {
    expect(timerStatus(timer, 1_000)).toEqual({
      kind: "running",
      remainingMs: 60_000,
    });
    expect(timerStatus(timer, 60_999)).toEqual({
      kind: "running",
      remainingMs: 1,
    });
  });

  it("says the time is up for a while, then shows nothing", () => {
    expect(timerStatus(timer, 61_000)).toEqual({ kind: "up" });
    expect(timerStatus(timer, 61_000 + TIMES_UP_SHOWN_MS - 1)).toEqual({
      kind: "up",
    });
    expect(timerStatus(timer, 61_000 + TIMES_UP_SHOWN_MS)).toEqual({
      kind: "none",
    });
  });

  it("shows nothing without a timer", () => {
    expect(timerStatus(null, 0)).toEqual({ kind: "none" });
    expect(timerStatus(undefined, 0)).toEqual({ kind: "none" });
  });
});

describe("formatCountdown", () => {
  it("rounds up to whole seconds, as m:ss", () => {
    expect(formatCountdown(60_000)).toBe("1:00");
    expect(formatCountdown(59_001)).toBe("1:00");
    expect(formatCountdown(59_000)).toBe("0:59");
    expect(formatCountdown(1)).toBe("0:01");
    expect(formatCountdown(0)).toBe("0:00");
    expect(formatCountdown(-5)).toBe("0:00");
    expect(formatCountdown(3_600_000)).toBe("60:00");
  });
});

describe("durationFromInput", () => {
  it("takes minutes and seconds the engine accepts", () => {
    expect(durationFromInput(2, 30)).toBe(150_000);
    expect(durationFromInput("", "45")).toBe(45_000);
    expect(durationFromInput("1", "")).toBe(60_000);
    expect(durationFromInput(0, 90)).toBe(90_000);
    expect(durationFromInput(60, 0)).toBe(3_600_000);
  });

  it("refuses anything else", () => {
    expect(durationFromInput(0, 0)).toBeNull();
    expect(durationFromInput("", "")).toBeNull();
    expect(durationFromInput(60, 1)).toBeNull();
    expect(durationFromInput(-1, 30)).toBeNull();
    expect(durationFromInput(1.5, 0)).toBeNull();
    expect(durationFromInput("x", 0)).toBeNull();
  });
});

describe("presetLabel", () => {
  it("names seconds and minutes", () => {
    expect(presetLabel(30)).toBe("30s");
    expect(presetLabel(60)).toBe("1 min");
    expect(presetLabel(600)).toBe("10 min");
  });
});
