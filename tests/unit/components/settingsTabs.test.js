import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";
import SettingsModal from "@/components/modals/SettingsModal.vue";
import { mountWithGame, seatedGame } from "../../helpers/game.ts";
import { ALICE, fakeAccountApi, signIn } from "../../helpers/account.ts";

// App Settings' tab strip and the tabs (#309).

const live = vi.hoisted(() => ({ state: null }));
vi.mock("@/game/session.ts", () => ({
  useSession: () => ({
    state: live.state,
    host: vi.fn(),
    join: vi.fn(),
    leave: vi.fn(),
    shareUrl: () => null,
  }),
}));

const voice = vi.hoisted(() => ({ on: null, state: null, calls: null }));
vi.mock("@/game/voice/index.ts", async (original) => {
  const real = await original();
  const { computed } = await import("vue");
  return {
    ...real,
    useVoice: () => ({
      ...real.useVoice(),
      available: computed(() => voice.on.value),
      state: voice.state,
      setMuted: (muted) => voice.calls.push(["muted", muted]),
      setDeafened: (deafened) => voice.calls.push(["deafened", deafened]),
      setCamera: (on) => voice.calls.push(["camera", on]),
    }),
  };
});

beforeEach(() => {
  localStorage.clear();
  live.state = ref({
    mode: "remote",
    sessionId: "mygame",
    role: "storyteller",
    connected: true,
    reconnecting: false,
    ping: null,
    error: null,
  });
  voice.on = ref(false);
  voice.state = ref({
    status: "on",
    muted: false,
    deafened: false,
    cameraWanted: false,
    canPublish: true,
    canPublishVideo: true,
  });
  voice.calls = [];
});

const mountSettings = async ({ tab, ...options } = {}) => {
  fakeAccountApi({ signedIn: ALICE });
  const mounted = mountWithGame(SettingsModal, {
    state: seatedGame(),
    mount: { attachTo: document.body },
    ...options,
  });
  signIn();
  mounted.ui.openSettings(tab);
  await nextTick();
  return mounted;
};

const tabs = (wrapper) => wrapper.findAll('[role="tab"]');
const selected = (wrapper) =>
  tabs(wrapper)
    .filter((t) => t.attributes("aria-selected") === "true")
    .map((t) => t.text());

describe("App Settings: the tab strip", () => {
  it("is titled App Settings, with six tabs and General first", async () => {
    const { wrapper } = await mountSettings();
    expect(wrapper.find("h3").text()).toBe("App Settings");
    expect(wrapper.find('[role="tablist"]').exists()).toBe(true);
    expect(tabs(wrapper).map((t) => t.text())).toEqual([
      "General",
      "User",
      "Chat",
      "Game",
      "Shortcuts",
      "Advanced",
    ]);
    expect(selected(wrapper)).toEqual(["General"]);
    const panel = wrapper.find('[role="tabpanel"]');
    expect(panel.attributes("aria-labelledby")).toBe(
      tabs(wrapper)[0].attributes("id"),
    );
    // one tab in the tab order: the selected one
    expect(tabs(wrapper).map((t) => t.attributes("tabindex"))).toEqual([
      "0",
      "-1",
      "-1",
      "-1",
      "-1",
      "-1",
    ]);
  });

  it("opens on the tab asked for, and switches on a click", async () => {
    const { wrapper, ui } = await mountSettings({ tab: "advanced" });
    expect(selected(wrapper)).toEqual(["Advanced"]);
    await wrapper.find('[data-test="settings-tab-user"]').trigger("click");
    expect(ui.settingsTab).toBe("user");
    expect(selected(wrapper)).toEqual(["User"]);
    expect(wrapper.find('[data-test="settings-panel-user"]').exists()).toBe(
      true,
    );
  });

  it("moves along the tabs with the arrow keys, Home and End", async () => {
    const { wrapper, ui } = await mountSettings({ tab: "general" });
    const list = wrapper.find('[role="tablist"]');
    await list.trigger("keydown", { key: "ArrowRight" });
    expect(ui.settingsTab).toBe("user");
    expect(document.activeElement?.textContent?.trim()).toBe("User");
    await list.trigger("keydown", { key: "ArrowLeft" });
    await list.trigger("keydown", { key: "ArrowLeft" });
    // wraps round
    expect(ui.settingsTab).toBe("advanced");
    await list.trigger("keydown", { key: "Home" });
    expect(ui.settingsTab).toBe("general");
    await list.trigger("keydown", { key: "End" });
    expect(ui.settingsTab).toBe("advanced");
    await list.trigger("keydown", { key: "x" });
    expect(ui.settingsTab).toBe("advanced");
  });
});

describe("App Settings: the tabs", () => {
  it("General: a size slider sets the size, clamped to a step", async () => {
    const { wrapper, ui } = await mountSettings({ tab: "general" });
    const slider = wrapper.find('[data-test="camera-size-slider"]');
    await slider.setValue("130");
    expect(ui.cameraSize).toBe(130);
    expect(wrapper.find('[data-test="camera-size-value"]').text()).toBe("130%");
  });

  it("General: the toggles show the stored flags (inverted where relabelled)", async () => {
    const { wrapper, ui } = await mountSettings({ tab: "general" });
    const sound = wrapper.find('[data-test="sound-effects"]');
    expect(sound.attributes("aria-pressed")).toBe("true");
    await sound.trigger("click");
    expect(ui.isMuted).toBe(true);
    expect(localStorage.getItem("muted")).toBe("1");
    expect(sound.attributes("aria-pressed")).toBe("false");
  });

  it("User: shows the account and opens its form", async () => {
    const { wrapper, ui } = await mountSettings({ tab: "user" });
    expect(wrapper.find('[data-test="settings-profile"]').text()).toContain(
      "Alice",
    );
    await wrapper.find('[data-test="account-menu"]').trigger("click");
    expect(ui.modals.settings).toBe(false);
  });

  it("User: shows the pronouns and opens the form on them (#307)", async () => {
    const { wrapper, ui } = await mountSettings({ tab: "user" });
    const account = signIn({ ...ALICE, pronouns: "she/her" });
    await nextTick();
    expect(wrapper.find('[data-test="settings-pronouns"]').text()).toBe(
      "she/her",
    );
    const row = wrapper.find('[data-test="change-pronouns"]');
    expect(row.text()).toContain("she/her");
    await row.trigger("click");
    expect(ui.modals.settings).toBe(false);
    expect(account.signInReason).toBe("account");
    expect(account.accountFocus).toBe("pronouns");
  });

  it("User: says none without pronouns (#307)", async () => {
    const { wrapper } = await mountSettings({ tab: "user" });
    expect(wrapper.find('[data-test="settings-pronouns"]').exists()).toBe(
      false,
    );
    expect(wrapper.find('[data-test="change-pronouns"]').text()).toContain(
      "none",
    );
  });

  it("Chat: says so without voice", async () => {
    const { wrapper } = await mountSettings({ tab: "chat" });
    expect(
      wrapper.find('[data-test="settings-chat-unavailable"]').exists(),
    ).toBe(true);
  });

  it("Chat: the microphone, listening and camera switches drive voice", async () => {
    voice.on.value = true;
    const { wrapper } = await mountSettings({ tab: "chat" });
    const mic = wrapper.find('[data-test="settings-microphone"]');
    expect(mic.attributes("aria-pressed")).toBe("true");
    await mic.trigger("click");
    await wrapper.find('[data-test="settings-listen"]').trigger("click");
    await wrapper.find('[data-test="settings-camera"]').trigger("click");
    expect(voice.calls).toEqual([
      ["muted", true],
      ["deafened", true],
      ["camera", true],
    ]);
  });

  it("Chat: a spectator's microphone and camera are greyed", async () => {
    voice.on.value = true;
    voice.state.value = { ...voice.state.value, canPublish: false };
    const { wrapper } = await mountSettings({ tab: "chat" });
    for (const id of ["settings-microphone", "settings-camera"]) {
      expect(
        wrapper.find(`[data-test="${id}"]`).attributes("disabled"),
      ).toBeDefined();
    }
  });

  it("Shortcuts: lists every action in two columns, each with its key", async () => {
    const storyteller = await mountSettings({ tab: "shortcuts" });
    const list = storyteller.wrapper.find('[data-test="settings-shortcuts"]');
    expect(list.findAll(".columns > ul")).toHaveLength(2);
    expect(list.text()).toContain("Gather Your Players");
    expect(list.find('[data-test="shortcut-settings"]').text()).toContain("Q");
    expect(list.find('[data-test="shortcut-deafen"]').text()).toContain("D");
    expect(list.find('[data-test="shortcut-mute"]').text()).toContain(".");
    expect(list.find('[data-test="shortcut-camera"]').text()).toContain(",");
    expect(list.text()).toContain("ESC");
    // F11 is the browser's: a badge, no +
    expect(list.find('[data-test="rebind-fullscreen"]').exists()).toBe(false);
    expect(list.find('[data-test="rebind-settings"]').exists()).toBe(true);

    // the same list for everyone (keys can be set before they're needed)
    const player = await mountSettings({ tab: "shortcuts", me: "p1" });
    const theirs = player.wrapper.find('[data-test="settings-shortcuts"]');
    expect(theirs.text()).toContain("Gather Your Players");
    expect(theirs.text()).toContain("Accept Chat Request 1");
  });

  it("Advanced: the help links open in a new tab", async () => {
    const { wrapper } = await mountSettings({ tab: "advanced" });
    const links = wrapper.findAll("a.item");
    expect(links.map((a) => a.attributes("target"))).toEqual([
      "_blank",
      "_blank",
    ]);
  });
});
