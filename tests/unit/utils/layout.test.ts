import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  LAYOUT_VERSION,
  MIN_WINDOW,
  clampRect,
  defaultLayout,
  defaultRect,
  dockedLeft,
  dragRect,
  floatingShown,
  gamePhase,
  leftTabs,
  openRight,
  parseLayout,
  resizeRect,
  rightTabs,
  serializeLayout,
  type Rect,
} from "@/utils/layout";

const viewport = { w: 1440, h: 900 };
const inside = (r: Rect, v = viewport) =>
  r.x >= 0 && r.y >= 0 && r.x + r.w <= v.w && r.y + r.h <= v.h;

describe("floating windows stay on screen", () => {
  it("drags, stopping at every edge", () => {
    const start = { x: 100, y: 100, w: 300, h: 400 };
    expect(dragRect(start, 50, 20, viewport)).toEqual({
      x: 150,
      y: 120,
      w: 300,
      h: 400,
    });
    expect(dragRect(start, -500, -500, viewport)).toMatchObject({ x: 0, y: 0 });
    expect(dragRect(start, 5000, 5000, viewport)).toMatchObject({
      x: 1140,
      y: 500,
    });
  });

  it("resizes from the corner, no smaller than the minimum and no further than the edge", () => {
    const start = { x: 1000, y: 600, w: 300, h: 200 };
    expect(resizeRect(start, 40, 50, viewport)).toEqual({
      x: 1000,
      y: 600,
      w: 340,
      h: 250,
    });
    expect(resizeRect(start, 2000, 2000, viewport)).toEqual({
      x: 1000,
      y: 600,
      w: 440,
      h: 300,
    });
    expect(resizeRect(start, -1000, -1000, viewport)).toEqual({
      x: 1000,
      y: 600,
      ...MIN_WINDOW,
    });
  });

  it("moves a window back on screen when the viewport shrinks", () => {
    const rect = { x: 1200, y: 700, w: 300, h: 300 };
    expect(clampRect(rect, { w: 800, h: 600 })).toEqual({
      x: 500,
      y: 300,
      w: 300,
      h: 300,
    });
    // a viewport smaller than the window: the window shrinks to fit
    expect(clampRect(rect, { w: 200, h: 100 })).toEqual({
      x: 0,
      y: 0,
      w: 200,
      h: 100,
    });
  });

  it("never leaves the viewport, whatever the drag or resize", () => {
    const num = fc.integer({ min: -5000, max: 5000 });
    fc.assert(
      fc.property(
        fc.record({
          x: num,
          y: num,
          w: fc.integer({ min: 0, max: 4000 }),
          h: fc.integer({ min: 0, max: 4000 }),
        }),
        num,
        num,
        fc.record({
          w: fc.integer({ min: 240, max: 4000 }),
          h: fc.integer({ min: 180, max: 3000 }),
        }),
        (rect, dx, dy, v) => {
          const start = clampRect(rect, v);
          return (
            inside(start, v) &&
            inside(dragRect(start, dx, dy, v), v) &&
            inside(resizeRect(start, dx, dy, v), v)
          );
        },
      ),
    );
  });

  it("first floats beside the tabs, offset for each window already out", () => {
    const first = defaultRect(viewport);
    const second = defaultRect(viewport, 1);
    expect(inside(first)).toBe(true);
    expect(second.x - first.x).toBe(30);
    expect(second.y - first.y).toBe(30);
  });
});

describe("the saved layout", () => {
  it("round-trips", () => {
    const layout = {
      ...defaultLayout(),
      left: "voice" as const,
      right: "firstNight" as const,
      floating: ["text" as const, "bluffs" as const],
      rects: {
        text: { x: 10, y: 20, w: 300, h: 400 },
        bluffs: { x: 50, y: 60, w: 250, h: 200 },
      },
      showNightOrders: true,
    };
    layout.expanded.characters = true;
    expect(parseLayout(serializeLayout(layout))).toEqual(layout);
    expect(JSON.parse(serializeLayout(layout)).v).toBe(LAYOUT_VERSION);
  });

  it("falls back to the default for anything missing, malformed or of another version", () => {
    expect(parseLayout(null)).toEqual(defaultLayout());
    expect(parseLayout("not json")).toEqual(defaultLayout());
    expect(parseLayout('{"v":99,"left":"voice"}')).toEqual(defaultLayout());
    const odd = parseLayout(
      JSON.stringify({
        v: LAYOUT_VERSION,
        left: "nope",
        right: 3,
        expanded: { characters: "yes", firstNight: true },
        floating: ["voice", "voice", "text", "evil"],
        rects: { voice: { x: 1, y: 2, w: 3, h: 4 }, text: { x: "a" } },
        showNightOrders: "true",
      }),
    );
    expect(odd.left).toBe("text");
    expect(odd.right).toBe(null);
    expect(odd.expanded).toEqual({
      characters: false,
      firstNight: true,
      otherNights: false,
    });
    // text has no usable position, so it docks
    expect(odd.floating).toEqual(["voice"]);
    expect(odd.showNightOrders).toBe(false);
  });
});

describe("which tabs and panels show", () => {
  it("left tabs follow what's available", () => {
    expect(
      leftTabs({ voice: true, text: true, npcs: false, bluffs: true }),
    ).toEqual(["voice", "text", "bluffs"]);
    // the bots (#248): last, and only when offered
    expect(
      leftTabs({
        voice: false,
        text: true,
        npcs: false,
        bluffs: false,
        bots: true,
      }),
    ).toEqual(["text", "bots"]);
  });

  it("storytellers get both night orders; players and spectators only with the setting", () => {
    const all = ["characters", "firstNight", "otherNights"];
    expect(
      rightTabs({ storyteller: true, showNightOrders: false, hasScript: true }),
    ).toEqual(all);
    expect(
      rightTabs({
        storyteller: false,
        showNightOrders: false,
        hasScript: true,
      }),
    ).toEqual(["characters"]);
    expect(
      rightTabs({ storyteller: false, showNightOrders: true, hasScript: true }),
    ).toEqual(all);
    expect(
      rightTabs({ storyteller: true, showNightOrders: true, hasScript: false }),
    ).toEqual([]);
  });

  it("a night panel left open hides when the viewer loses its tab", () => {
    expect(openRight({ right: "otherNights" }, ["characters"])).toBe(null);
    expect(openRight({ right: "characters" }, ["characters"])).toBe(
      "characters",
    );
  });

  it("a floating panel isn't docked too, except on a narrow screen where nothing floats", () => {
    const layout = { left: "text" as const, floating: ["text" as const] };
    const tabs = ["voice", "text"] as const;
    expect(dockedLeft(layout, tabs, false)).toBe(null);
    expect(floatingShown(layout, tabs, false)).toEqual(["text"]);
    expect(dockedLeft(layout, tabs, true)).toBe("text");
    expect(floatingShown(layout, tabs, true)).toEqual([]);
    // no tab, no panel
    expect(dockedLeft({ left: "npcs", floating: [] }, tabs, false)).toBe(null);
    expect(floatingShown({ floating: ["npcs"] }, tabs, false)).toEqual([]);
  });
});

describe("the game phase", () => {
  const pub = (time: "day" | "night", number: number, result?: unknown) => ({
    phase: { time, number },
    result,
  });
  it("is in between games before the first night and after a result", () => {
    expect(gamePhase(pub("day", 0))).toEqual({ kind: "between" });
    expect(gamePhase(pub("day", 3, { winner: "good" }))).toEqual({
      kind: "between",
    });
  });
  it("counts days and nights", () => {
    expect(gamePhase(pub("night", 1))).toEqual({ kind: "night", number: 1 });
    expect(gamePhase(pub("day", 1))).toEqual({ kind: "day", number: 1 });
  });
});
