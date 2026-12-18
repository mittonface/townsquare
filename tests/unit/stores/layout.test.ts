import { afterEach, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useLayoutStore } from "@/stores/layout";
import { LAYOUT_KEY } from "@/utils/layout";

const fresh = () => {
  setActivePinia(createPinia());
  return useLayoutStore();
};

const originalMatchMedia = window.matchMedia;
const narrowScreen = () => {
  window.matchMedia = ((query: string) => ({
    matches: query.includes("max-width"),
  })) as unknown as typeof window.matchMedia;
};

afterEach(() => {
  window.matchMedia = originalMatchMedia;
});

describe("the layout store", () => {
  it("docks one left panel at a time, and a tab closes its own", () => {
    const layout = fresh();
    expect(layout.state.left).toBe("text");
    layout.toggleLeft("voice");
    expect(layout.state.left).toBe("voice");
    layout.toggleLeft("voice");
    expect(layout.state.left).toBe(null);
  });

  it("pops panels out, stacks them, brings one forward and docks it back", () => {
    const layout = fresh();
    layout.popOut("text");
    expect(layout.state.left).toBe(null);
    layout.popOut("voice");
    expect(layout.state.floating).toEqual(["text", "voice"]);
    // the second window is offset from the first
    expect(layout.state.rects.voice!.x).toBeGreaterThan(
      layout.state.rects.text!.x,
    );
    // a floating panel's tab brings it to the front, it doesn't dock it
    layout.toggleLeft("text");
    expect(layout.state.floating).toEqual(["voice", "text"]);
    expect(layout.state.left).toBe(null);
    layout.dock("voice");
    expect(layout.state.floating).toEqual(["text"]);
    expect(layout.state.left).toBe("voice");
  });

  it("remembers where a closed window was", () => {
    const layout = fresh();
    layout.popOut("bluffs");
    layout.placeWindow("bluffs", { x: 400, y: 300, w: 260, h: 220 });
    layout.closeFloating("bluffs");
    expect(layout.state.floating).toEqual([]);
    layout.popOut("bluffs");
    expect(layout.state.rects.bluffs).toEqual({
      x: 400,
      y: 300,
      w: 260,
      h: 220,
    });
  });

  it("keeps a placed window inside the viewport", () => {
    const layout = fresh();
    layout.viewport = { w: 1000, h: 700 };
    layout.popOut("npcs");
    layout.placeWindow("npcs", { x: 5000, y: -50, w: 300, h: 300 });
    expect(layout.state.rects.npcs).toEqual({ x: 700, y: 0, w: 300, h: 300 });
  });

  it("cycles a right tab: closed, compact, detailed, closed (#280)", () => {
    const layout = fresh();
    layout.cycleRight("characters");
    expect([layout.state.right, layout.state.expanded.characters]).toEqual([
      "characters",
      false,
    ]);
    layout.cycleRight("characters");
    expect([layout.state.right, layout.state.expanded.characters]).toEqual([
      "characters",
      true,
    ]);
    layout.cycleRight("characters");
    expect(layout.state.right).toBeNull();
    // the remembered detailed view doesn't decide how a tab opens
    layout.cycleRight("characters");
    expect([layout.state.right, layout.state.expanded.characters]).toEqual([
      "characters",
      false,
    ]);
    // another tab opens compact, and the first one's state is not carried over
    layout.cycleRight("characters");
    layout.cycleRight("firstNight");
    expect([layout.state.right, layout.state.expanded.firstNight]).toEqual([
      "firstNight",
      false,
    ]);
  });

  it("saves to localStorage and restores on the next load", () => {
    const layout = fresh();
    layout.popOut("text");
    layout.placeWindow("text", { x: 123, y: 77, w: 333, h: 444 });
    layout.cycleRight("characters");
    layout.toggleExpanded("characters");
    layout.toggleNightOrders();
    expect(localStorage.getItem(LAYOUT_KEY)).toContain('"v":1');
    const again = fresh();
    expect(again.state.floating).toEqual(["text"]);
    expect(again.state.rects.text).toEqual({ x: 123, y: 77, w: 333, h: 444 });
    expect(again.state.right).toBe("characters");
    expect(again.state.expanded.characters).toBe(true);
    expect(again.state.showNightOrders).toBe(true);
  });

  it("on a narrow screen: nothing pops out, and only one sheet is open", () => {
    narrowScreen();
    const layout = fresh();
    expect(layout.narrow).toBe(true);
    layout.popOut("text");
    expect(layout.state.floating).toEqual([]);
    layout.cycleRight("characters");
    expect(layout.state.right).toBe("characters");
    expect(layout.state.left).toBe(null);
    layout.toggleLeft("voice");
    expect(layout.state.left).toBe("voice");
    expect(layout.state.right).toBe(null);
  });

  it("reset goes back to the default layout but keeps the night order setting", () => {
    const layout = fresh();
    layout.toggleNightOrders(true);
    layout.popOut("text");
    layout.cycleRight("firstNight");
    layout.reset();
    expect(layout.state.left).toBe("text");
    expect(layout.state.floating).toEqual([]);
    expect(layout.state.right).toBe(null);
    expect(layout.state.showNightOrders).toBe(true);
  });
});
