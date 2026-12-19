// The push-to-talk key (#303, src/game/voice/pushToTalk.ts): held on
// keydown, let go on keyup (matched by code too), and let go at once when
// the window loses focus, is hidden or left. A press is guarded; a release
// never is.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { computed, ref } from "vue";
import { bindPushToTalk } from "@/game/voice/pushToTalk";
import { shortcutBlocked } from "@/utils/shortcuts";

let calls: unknown[][];
let ptt: ReturnType<typeof ref<boolean>>;
let state: ReturnType<typeof ref<{ canPublish: boolean; deafened: boolean }>>;
let available: ReturnType<typeof ref<boolean>>;
let key: string | null;
let modalOpen: boolean;
let unbind: () => void;

const voice = () => ({
  available: computed(() => !!available.value),
  pushToTalk: computed(() => !!ptt.value),
  state: computed(() => state.value as never),
  setTalking: async (held: boolean, options?: { immediate?: boolean }) => {
    calls.push(options?.immediate ? [held, "now"] : [held]);
  },
});

beforeEach(() => {
  calls = [];
  ptt = ref(true);
  state = ref({ canPublish: true, deafened: false });
  available = ref(true);
  key = ".";
  modalOpen = false;
  unbind = bindPushToTalk({
    voice: voice(),
    key: () => key,
    blocked: (e) => shortcutBlocked(e, { settings: modalOpen }),
  });
});
afterEach(() => {
  unbind();
  document.body.innerHTML = "";
});

const down = (init: KeyboardEventInit, target: EventTarget = window) => {
  const e = new KeyboardEvent("keydown", {
    bubbles: true,
    cancelable: true,
    ...init,
  });
  target.dispatchEvent(e);
  return e;
};
const up = (init: KeyboardEventInit, target: EventTarget = window) =>
  target.dispatchEvent(
    new KeyboardEvent("keyup", { bubbles: true, cancelable: true, ...init }),
  );
const dot = { key: ".", code: "Period" };

describe("the push-to-talk key (#303)", () => {
  it("holds on keydown, ignores repeats, and lets go on keyup", () => {
    const e = down(dot);
    expect(e.defaultPrevented).toBe(true);
    down({ ...dot, repeat: true });
    down(dot); // a keydown without repeat set, while held
    expect(calls).toEqual([[true]]);
    up(dot);
    expect(calls).toEqual([[true], [false]]);
  });

  it("works with focus on the page's body (listens on window)", () => {
    down(dot, document.body);
    up(dot, document.body);
    expect(calls).toEqual([[true], [false]]);
  });

  it("lets go when Shift turned [.] into [>] mid-hold (same code)", () => {
    down(dot);
    up({ key: ">", code: "Period", shiftKey: true });
    expect(calls).toEqual([[true], [false]]);
  });

  it("lets go at once when the window loses focus, is hidden or left", () => {
    for (const fire of [
      () => window.dispatchEvent(new Event("blur")),
      () => {
        Object.defineProperty(document, "visibilityState", {
          value: "hidden",
          configurable: true,
        });
        document.dispatchEvent(new Event("visibilitychange"));
        Object.defineProperty(document, "visibilityState", {
          value: "visible",
          configurable: true,
        });
      },
      () => window.dispatchEvent(new Event("pagehide")),
      () => window.dispatchEvent(new Event("contextmenu")),
    ]) {
      calls = [];
      down(dot);
      fire();
      expect(calls).toEqual([[true], [false, "now"]]);
      // the key's own release later changes nothing
      up(dot);
      expect(calls).toEqual([[true], [false, "now"]]);
    }
  });

  it("isn't let go by a hold-to-talk button's own cancelled long-press menu", () => {
    down(dot);
    const menu = new Event("contextmenu", { cancelable: true });
    menu.preventDefault();
    window.dispatchEvent(menu);
    expect(calls).toEqual([[true]]);
  });

  it("is blocked while typing, in a modal, or with a modifier; the release never is", () => {
    const input = document.createElement("input");
    document.body.appendChild(input);
    down(dot, input);
    down({ ...dot, ctrlKey: true });
    down({ ...dot, shiftKey: true });
    modalOpen = true;
    down(dot);
    expect(calls).toEqual([]);

    // held, then a modal opens and focus moves into a field: still let go
    modalOpen = false;
    down(dot);
    modalOpen = true;
    up(dot, input);
    expect(calls).toEqual([[true], [false]]);
  });

  it("does nothing with an open mic (the keyup toggle handles [.])", () => {
    ptt.value = false;
    const e = down(dot);
    up(dot);
    expect(e.defaultPrevented).toBe(false);
    expect(calls).toEqual([]);
  });

  it("does nothing for spectators, while deafened, or without voice", () => {
    state.value = { canPublish: false, deafened: false };
    down(dot);
    up(dot);
    state.value = { canPublish: true, deafened: true };
    down(dot);
    up(dot);
    state.value = { canPublish: true, deafened: false };
    available.value = false;
    down(dot);
    up(dot);
    expect(calls).toEqual([]);
  });

  it("follows a rebound key, and none when unbound", () => {
    key = "m";
    down(dot);
    up(dot);
    expect(calls).toEqual([]);
    down({ key: "m", code: "KeyM" });
    up({ key: "m", code: "KeyM" });
    expect(calls).toEqual([[true], [false]]);
    // capital M (caps lock) is the same key
    down({ key: "M", code: "KeyM" });
    up({ key: "M", code: "KeyM" });
    expect(calls).toHaveLength(4);
    key = null;
    down({ key: "m", code: "KeyM" });
    expect(calls).toHaveLength(4);
  });

  it("lets go when unbound (the app unmounting)", () => {
    down(dot);
    unbind();
    expect(calls).toEqual([[true], [false, "now"]]);
    down(dot);
    expect(calls).toHaveLength(2);
    unbind = () => {};
  });
});
