import { describe, expect, it } from "vitest";
import {
  arcPoints,
  envelopeWidth,
  freshWhispers,
  MIN_ENVELOPE_PX,
  STALE_AFTER,
} from "@/game/whispers.ts";
import type { Whisper } from "../../../engine/index.ts";

const w = (id: number): Whisper => ({
  id,
  from: "s1",
  to: "s2",
  size: "small",
});

describe("freshWhispers (#333)", () => {
  it("shows only whispers newer than the last view shown", () => {
    const list = [w(3), w(5), w(7)];
    expect(freshWhispers(list, 5, 7).map((x) => x.id)).toEqual([7]);
    expect(freshWhispers(list, 7, 8)).toEqual([]);
    expect(freshWhispers(list, 2, 7).map((x) => x.id)).toEqual([3, 5, 7]);
  });

  it("skips stale ones, as after a reconnect", () => {
    const list = [w(3), w(20)];
    expect(freshWhispers(list, 0, 20 + STALE_AFTER - 1)).toEqual([w(20)]);
    expect(freshWhispers(list, 0, 20 + STALE_AFTER)).toEqual([]);
  });
});

describe("envelopeWidth (#333)", () => {
  it("grows with the bucket and the card, never below the minimum", () => {
    const sizes = (["small", "medium", "large"] as const).map((s) =>
      envelopeWidth(s, 200),
    );
    expect(sizes[0]).toBeLessThan(sizes[1]);
    expect(sizes[1]).toBeLessThan(sizes[2]);
    expect(envelopeWidth("large", 400)).toBeGreaterThan(sizes[2]);
    expect(envelopeWidth("small", 10)).toBe(MIN_ENVELOPE_PX);
  });
});

describe("arcPoints (#333)", () => {
  it("runs from one seat to the other, bowed away from the centre", () => {
    const centre = { x: 0, y: 0 };
    // two seats at the top of the circle: the arc bows upwards (away)
    const from = { x: -50, y: -100 };
    const to = { x: 50, y: -100 };
    const points = arcPoints(from, to, centre, 10);
    expect(points).toHaveLength(11);
    expect(points[0]).toEqual(from);
    expect(points[10]).toEqual(to);
    expect(points[5].x).toBeCloseTo(0);
    expect(points[5].y).toBeLessThan(-100);
    // and at the bottom, downwards
    const low = arcPoints({ x: 50, y: 100 }, { x: -50, y: 100 }, centre);
    expect(low[5].y).toBeGreaterThan(100);
  });
});
