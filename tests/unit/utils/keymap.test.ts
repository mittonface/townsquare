import { describe, expect, it } from "vitest";
import {
  ACTIONS,
  ACTION_IDS,
  FIXED_KEYS,
  actionsFor,
  allClashes,
  clashes,
  contextsOverlap,
  isAssignable,
  keyAriaName,
  keyFor,
  keyLabel,
  normalizeKey,
  parseOverrides,
  resolveAction,
  serializeOverrides,
  type Context,
} from "@/utils/keymap";

const ctx = (...c: Context[]) => new Set<Context>(c);
const storyteller = ctx("storyteller", "no-nomination");
const player = ctx("player", "no-nomination");

describe("the keymap's actions", () => {
  it("lists every action once, in ACTION_IDS order", () => {
    expect(ACTIONS.map((a) => a.id)).toEqual([...ACTION_IDS]);
  });

  it("has #240's default keys", () => {
    const keys = Object.fromEntries(ACTIONS.map((a) => [a.id, a.defaultKey]));
    expect(keys).toEqual({
      gather: "1",
      edition: "2",
      npcs: "4",
      characters: "5",
      reveal: "g",
      leave: "l",
      "private-chat": "enter",
      "accept-invite-1": "1",
      "accept-invite-2": "2",
      "accept-invite-3": "3",
      vote: "space",
      "raise-hand": "space",
      "leave-chat": "backspace",
      "town-square": "t",
      phase: "n",
      "character-sheet": "c",
      "night-order": "o",
      "vote-history": "v",
      recall: "r",
      timer: "z",
      deafen: "d",
      mute: ".",
      camera: ",",
      fullscreen: "f11",
      settings: "q",
      shortcuts: "/",
      reload: null,
      // moved from Settings (#332): no default key
      "copy-link": null,
      "send-characters": null,
      "end-game-good": null,
      "end-game-evil": null,
      "new-game": null,
      storytellers: null,
      "lower-all-hands": null,
      "secret-vote": null,
      "two-votes": null,
      "cameras-allowed": null,
      reference: null,
      "game-state": null,
    });
  });

  it("has no clashes by default", () => {
    expect(allClashes()).toEqual([]);
  });

  it("never puts a default on a fixed key", () => {
    for (const a of ACTIONS) {
      if (a.defaultKey) expect(isAssignable(a.defaultKey)).toBe(true);
    }
  });

  it("has one hold action: Mute Mic / Push-to-Talk on [.], rebindable (#303)", () => {
    const holds = ACTIONS.filter((a) => a.hold);
    expect(holds.map((a) => a.id)).toEqual(["mute"]);
    expect(holds[0]).toMatchObject({
      label: "Mute Mic / Push-to-Talk",
      defaultKey: ".",
      contexts: [],
      rebindable: true,
    });
    expect(keyFor("mute", { mute: "m" })).toBe("m");
    expect(resolveAction("m", player, { mute: "m" })?.id).toBe("mute");
  });

  it("keeps F11 the browser's: fixed, and never run by the app", () => {
    const f11 = ACTIONS.find((a) => a.id === "fullscreen")!;
    expect(f11.rebindable).toBe(false);
    expect(actionsFor("F11").map((a) => a.id)).toEqual(["fullscreen"]);
    expect(resolveAction("F11", player)).toBeUndefined();
  });
});

describe("keys", () => {
  it("normalizes event keys", () => {
    expect(normalizeKey(" ")).toBe("space");
    expect(normalizeKey("Spacebar")).toBe("space");
    expect(normalizeKey("Q")).toBe("q");
    expect(normalizeKey("Enter")).toBe("enter");
    expect(normalizeKey(".")).toBe(".");
    expect(normalizeKey(",")).toBe(",");
    expect(normalizeKey("F11")).toBe("f11");
    expect(normalizeKey("space")).toBe("space");
  });

  it("labels badges and names keys for aria-keyshortcuts", () => {
    expect(keyLabel("enter")).toBe("ENTER");
    expect(keyLabel("space")).toBe("SPACE");
    expect(keyLabel("n")).toBe("N");
    expect(keyLabel(".")).toBe(".");
    expect(keyAriaName("enter")).toBe("Enter");
    expect(keyAriaName("space")).toBe("Space");
    expect(keyAriaName("backspace")).toBe("Backspace");
    expect(keyAriaName("n")).toBe("N");
    expect(keyAriaName("1")).toBe("1");
    expect(keyAriaName("f11")).toBe("F11");
  });

  it("keeps fixed and modifier keys from actions", () => {
    for (const k of FIXED_KEYS) expect(isAssignable(k)).toBe(false);
    for (const k of ["shift", "control", "alt", "meta", "dead", ""]) {
      expect(isAssignable(k)).toBe(false);
    }
    expect(isAssignable("k")).toBe(true);
    expect(isAssignable(".")).toBe(true);
  });
});

describe("overrides", () => {
  it("replace a default key, or unbind with null", () => {
    expect(keyFor("settings")).toBe("q");
    expect(keyFor("settings", { settings: "k" })).toBe("k");
    expect(keyFor("settings", { settings: null })).toBeNull();
    expect(actionsFor("q", { settings: "k" })).toEqual([]);
    expect(actionsFor("K", { settings: "k" }).map((a) => a.id)).toEqual([
      "settings",
    ]);
  });

  it("can't move a fixed action", () => {
    expect(keyFor("fullscreen", { fullscreen: "k" })).toBe("f11");
  });

  it("bind an unbound action", () => {
    expect(keyFor("reload")).toBeNull();
    expect(keyFor("reload", { reload: "y" })).toBe("y");
  });
});

describe("contexts", () => {
  it("runs a storyteller's keys for storytellers only", () => {
    expect(resolveAction("1", storyteller)?.id).toBe("gather");
    expect(resolveAction("1", player)).toBeUndefined();
    expect(resolveAction("n", player)).toBeUndefined();
    expect(resolveAction("q", player)?.id).toBe("settings");
    expect(resolveAction("q", storyteller)?.id).toBe("settings");
    expect(resolveAction(" ", player)?.id).toBe("raise-hand");
  });

  it("knows which contexts exclude each other", () => {
    expect(contextsOverlap(["storyteller"], ["player"])).toBe(false);
    expect(contextsOverlap(["nomination"], ["no-nomination"])).toBe(false);
    expect(contextsOverlap(["player", "invite-pending"], ["storyteller"])).toBe(
      false,
    );
    expect(contextsOverlap(["storyteller"], [])).toBe(true);
    expect(contextsOverlap(["player"], ["invite-pending"])).toBe(true);
    expect(contextsOverlap(["storyteller"], ["nomination"])).toBe(true);
  });

  // #309's decisions: a player's [1]-[3] accept chat requests beside the
  // storyteller's [1]-[5]; [Space] raises a hand with no nomination open and
  // votes during one. Those contexts don't overlap, so the keys can share.
  it("leaves room for the decided shared keys", () => {
    expect(contextsOverlap(["player", "invite-pending"], ["storyteller"])).toBe(
      false,
    );
    expect(contextsOverlap(["no-nomination"], ["nomination"])).toBe(false);
  });

  it("clashes an always-on action with a storyteller's key", () => {
    expect(clashes("leave", "1")).toEqual(["gather", "accept-invite-1"]);
    expect(clashes("gather", "t")).toEqual(["town-square"]);
  });

  it("shares [1]-[3] between a storyteller and a player with a chat request", () => {
    const invited = ctx("player", "no-nomination", "invite-pending");
    expect(resolveAction("1", invited)?.id).toBe("accept-invite-1");
    expect(resolveAction("3", invited)?.id).toBe("accept-invite-3");
    expect(resolveAction("2", storyteller)?.id).toBe("edition");
    expect(resolveAction("1", player)).toBeUndefined();
  });

  it("puts [Space] on voting during a nomination, on the hand otherwise", () => {
    expect(resolveAction(" ", ctx("player", "nomination"))?.id).toBe("vote");
    expect(resolveAction(" ", ctx("storyteller", "nomination"))?.id).toBe(
      "vote",
    );
    expect(resolveAction(" ", storyteller)?.id).toBe("raise-hand");
  });

  it("puts the most specific action first on a shared key", () => {
    // town square (always) moved onto N, the storyteller's phase key
    const o = { "town-square": "n" };
    expect(actionsFor("n", o).map((a) => a.id)).toEqual([
      "phase",
      "town-square",
    ]);
    expect(resolveAction("n", storyteller, o)?.id).toBe("phase");
    expect(resolveAction("n", player, o)?.id).toBe("town-square");
    // and that is a clash: a storyteller can't reach Show Town Square
    expect(clashes("town-square", "n")).toEqual(["phase"]);
    expect(allClashes(o)).toEqual([["town-square", "phase"]]);
  });

  it("finds no clash with an action's own key, or an unbound one", () => {
    expect(clashes("settings", "q")).toEqual([]);
    expect(clashes("town-square", "q", { settings: null })).toEqual([]);
  });
});

describe("persistence", () => {
  it("reads overrides tolerantly", () => {
    expect(parseOverrides(null)).toEqual({});
    expect(parseOverrides("")).toEqual({});
    expect(parseOverrides("not json")).toEqual({});
    expect(parseOverrides("[1,2]")).toEqual({});
    expect(parseOverrides('"q"')).toEqual({});
    expect(
      parseOverrides(
        JSON.stringify({
          settings: "K",
          "town-square": null,
          reload: "y",
          nope: "x",
          fullscreen: "k",
          phase: 3,
          timer: "escape",
          recall: "r",
          npcs: "Shift",
        }),
      ),
    ).toEqual({ settings: "k", "town-square": null, reload: "y" });
  });

  it("drops an unbound action that had no key anyway", () => {
    expect(parseOverrides(JSON.stringify({ reload: null }))).toEqual({});
  });

  it("stores only what differs from the defaults", () => {
    expect(serializeOverrides({})).toBeNull();
    expect(serializeOverrides({ settings: "q" })).toBeNull();
    const raw = serializeOverrides({ settings: "k", timer: null });
    expect(JSON.parse(raw!)).toEqual({ settings: "k", timer: null });
    expect(parseOverrides(raw)).toEqual({ settings: "k", timer: null });
  });
});
