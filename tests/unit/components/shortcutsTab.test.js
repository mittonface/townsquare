import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import SettingsModal from "@/components/modals/SettingsModal.vue";
import { dialog } from "@/utils/dialog.ts";
import { KEYMAP_KEY } from "@/utils/keymap.ts";
import { useKeymapStore } from "@/stores/keymap.ts";
import { mountWithGame, seatedGame } from "../../helpers/game.ts";

// App Settings' Shortcuts tab (#309): + captures the next key, Escape
// cancels, a clash asks Swap / Replace / Cancel, Reset All Shortcuts.

beforeEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

const mountTab = async (me = "st") => {
  const mounted = mountWithGame(SettingsModal, {
    state: seatedGame(),
    me,
    mount: { attachTo: document.body },
  });
  mounted.ui.openSettings("shortcuts");
  await nextTick();
  return { ...mounted, keymap: useKeymapStore() };
};

/** A key press (down, then up) from the focused element, like a keyboard. */
const press = async (key, init = {}) => {
  const target = document.activeElement ?? document.body;
  const events = ["keydown", "keyup"].map(
    (type) =>
      new KeyboardEvent(type, {
        key,
        bubbles: true,
        cancelable: true,
        ...init,
      }),
  );
  for (const event of events) target.dispatchEvent(event);
  await nextTick();
  return events;
};

const keyOf = (wrapper, id) =>
  wrapper.find(`[data-test="shortcut-${id}"] [data-test="shortcut-key"]`);

describe("the Shortcuts tab", () => {
  it("+ then a key rebinds the action, kept in localStorage", async () => {
    const { wrapper, keymap } = await mountTab();
    await wrapper.find('[data-test="rebind-settings"]').trigger("click");
    expect(keyOf(wrapper, "settings").text()).toBe("Press a key…");
    const [down, up] = await press("k");
    // nothing else sees the key: not the modal, not the app's shortcuts
    expect(down.defaultPrevented).toBe(true);
    expect(up.defaultPrevented).toBe(true);
    expect(keyOf(wrapper, "settings").text()).toBe("K");
    expect(keymap.keyFor("settings")).toBe("k");
    expect(JSON.parse(localStorage.getItem(KEYMAP_KEY))).toEqual({
      settings: "k",
    });
    // the capture is over: the next key is the app's again
    const [next] = await press("j");
    expect(next.defaultPrevented).toBe(false);
  });

  it("rebinds Mute Mic / Push-to-Talk, the hold action (#303), like any other", async () => {
    const { wrapper, keymap } = await mountTab("p1");
    const row = wrapper.find('[data-test="shortcut-mute"]');
    expect(row.find(".label").text()).toBe("Mute Mic / Push-to-Talk");
    expect(keyOf(wrapper, "mute").text()).toBe(".");
    await wrapper.find('[data-test="rebind-mute"]').trigger("click");
    await press("m");
    expect(keyOf(wrapper, "mute").text()).toBe("M");
    expect(keymap.keyFor("mute")).toBe("m");
  });

  it("Escape cancels without closing Settings; modifiers and fixed keys are ignored", async () => {
    const { wrapper, keymap, ui } = await mountTab();
    await wrapper.find('[data-test="rebind-settings"]').trigger("click");
    await press("Shift");
    await press("K", { shiftKey: true });
    await press("ArrowUp");
    expect(keyOf(wrapper, "settings").text()).toBe("Press a key…");
    const [, up] = await press("Escape");
    expect(up.defaultPrevented).toBe(true);
    expect(keyOf(wrapper, "settings").text()).toBe("Q");
    expect(keymap.keyFor("settings")).toBe("q");
    expect(ui.modals.settings).toBe(true);
  });

  it("a clash offers Swap: the other action takes the old key", async () => {
    const { wrapper, keymap } = await mountTab();
    await wrapper.find('[data-test="rebind-town-square"]').trigger("click");
    await press("n");
    const clash = wrapper.find('[data-test="shortcut-clash"]');
    expect(clash.text()).toContain("Go to Night Phase (storyteller)");
    expect(keymap.keyFor("town-square")).toBe("t");
    await clash.find('[data-test="shortcut-swap"]').trigger("click");
    expect(keymap.keyFor("town-square")).toBe("n");
    expect(keymap.keyFor("phase")).toBe("t");
    expect(wrapper.find('[data-test="shortcut-clash"]').exists()).toBe(false);
  });

  it("Replace leaves the other actions without a key; Cancel changes nothing", async () => {
    const { wrapper, keymap } = await mountTab();
    await wrapper.find('[data-test="rebind-leave"]').trigger("click");
    await press("1");
    // the storyteller's Gather and a player's first chat request
    await wrapper.find('[data-test="shortcut-replace"]').trigger("click");
    expect(keymap.keyFor("leave")).toBe("1");
    expect(keymap.keyFor("gather")).toBeNull();
    expect(keymap.keyFor("accept-invite-1")).toBeNull();
    expect(keyOf(wrapper, "gather").exists()).toBe(false);

    await wrapper.find('[data-test="rebind-timer"]').trigger("click");
    await press("q");
    await wrapper.find('[data-test="shortcut-cancel"]').trigger("click");
    expect(keymap.keyFor("timer")).toBe("z");
    expect(keymap.keyFor("settings")).toBe("q");
  });

  it("shares a key where the contexts can't both hold, with no warning", async () => {
    const { wrapper, keymap } = await mountTab();
    // [Space] votes during a nomination: hand-raising can move to [H] and
    // back without a clash with anything
    await wrapper.find('[data-test="rebind-raise-hand"]').trigger("click");
    await press("h");
    expect(keymap.keyFor("raise-hand")).toBe("h");
    await wrapper.find('[data-test="rebind-raise-hand"]').trigger("click");
    await press(" ");
    expect(wrapper.find('[data-test="shortcut-clash"]').exists()).toBe(false);
    expect(keymap.keyFor("raise-hand")).toBe("space");
  });

  it("Reset All Shortcuts asks, then puts every default back", async () => {
    const { wrapper, keymap } = await mountTab();
    const reset = wrapper.find('[data-test="shortcuts-reset-all"]');
    keymap.rebind("settings", "k");
    keymap.clear("timer");
    await nextTick();

    const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(false);
    await reset.trigger("click");
    await nextTick();
    expect(confirm).toHaveBeenCalled();
    expect(keymap.keyFor("settings")).toBe("k");

    confirm.mockResolvedValue(true);
    await reset.trigger("click");
    await nextTick();
    expect(keymap.keyFor("settings")).toBe("q");
    expect(keymap.keyFor("timer")).toBe("z");
    expect(localStorage.getItem(KEYMAP_KEY)).toBeNull();
  });
});
