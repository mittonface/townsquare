import { afterEach, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { useKeymapStore } from "@/stores/keymap";
import { KEYMAP_KEY, type Context } from "@/utils/keymap";

const fresh = () => {
  setActivePinia(createPinia());
  return useKeymapStore();
};

const stored = () => {
  const raw = localStorage.getItem(KEYMAP_KEY);
  return raw === null ? null : JSON.parse(raw);
};

afterEach(() => localStorage.clear());

describe("the keymap store", () => {
  it("starts on the defaults, storing nothing", () => {
    const keymap = fresh();
    expect(keymap.keyFor("settings")).toBe("q");
    expect(keymap.overrides).toEqual({});
    expect(stored()).toBeNull();
  });

  it("rebinds an action and keeps it across a reload", () => {
    const keymap = fresh();
    expect(keymap.rebind("settings", "K")).toBe(true);
    expect(keymap.keyFor("settings")).toBe("k");
    expect(stored()).toEqual({ settings: "k" });
    // a reload reads it back
    expect(fresh().keyFor("settings")).toBe("k");
  });

  it("refuses fixed keys and fixed actions", () => {
    const keymap = fresh();
    expect(keymap.rebind("settings", "Escape")).toBe(false);
    expect(keymap.rebind("settings", "ArrowUp")).toBe(false);
    expect(keymap.rebind("fullscreen", "k")).toBe(false);
    keymap.clear("fullscreen");
    expect(keymap.keyFor("fullscreen")).toBe("f11");
    expect(keymap.keyFor("settings")).toBe("q");
    expect(stored()).toBeNull();
  });

  it("rebinding to the default forgets the override", () => {
    const keymap = fresh();
    keymap.rebind("settings", "k");
    keymap.rebind("settings", "q");
    expect(keymap.overrides).toEqual({});
    expect(stored()).toBeNull();
  });

  it("clears an action's key", () => {
    const keymap = fresh();
    keymap.clear("town-square");
    expect(keymap.keyFor("town-square")).toBeNull();
    expect(stored()).toEqual({ "town-square": null });
    expect(fresh().keyFor("town-square")).toBeNull();
  });

  it("swaps two actions' keys", () => {
    const keymap = fresh();
    keymap.swap("town-square", "phase");
    expect(keymap.keyFor("town-square")).toBe("n");
    expect(keymap.keyFor("phase")).toBe("t");
    expect(fresh().keyFor("phase")).toBe("t");
    // swapping back stores nothing
    keymap.swap("town-square", "phase");
    expect(stored()).toBeNull();
  });

  it("reports clashes against the current keys", () => {
    const keymap = fresh();
    expect(keymap.clashes("town-square", "n")).toEqual(["phase"]);
    keymap.rebind("phase", "m");
    expect(keymap.clashes("town-square", "n")).toEqual([]);
    expect(keymap.clashes("town-square", "m")).toEqual(["phase"]);
  });

  it("resolves keys with the overrides", () => {
    const keymap = fresh();
    const player = new Set<Context>(["player", "no-nomination"]);
    keymap.rebind("settings", "k");
    expect(keymap.resolveAction("q", player)).toBeUndefined();
    expect(keymap.resolveAction("K", player)?.id).toBe("settings");
  });

  it("resets one action, or all of them", () => {
    const keymap = fresh();
    keymap.rebind("settings", "k");
    keymap.clear("timer");
    keymap.reset("settings");
    expect(keymap.keyFor("settings")).toBe("q");
    expect(stored()).toEqual({ timer: null });
    keymap.rebind("settings", "k");
    keymap.resetAll();
    expect(keymap.keyFor("settings")).toBe("q");
    expect(keymap.keyFor("timer")).toBe("z");
    expect(stored()).toBeNull();
  });

  it("ignores junk in storage", () => {
    localStorage.setItem(KEYMAP_KEY, "{not json");
    expect(fresh().keyFor("settings")).toBe("q");
    localStorage.setItem(
      KEYMAP_KEY,
      JSON.stringify({ bogus: "x", settings: 4 }),
    );
    expect(fresh().overrides).toEqual({});
  });
});
