import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";
import SettingsModal from "@/components/modals/SettingsModal.vue";
import { dialog } from "@/utils/dialog";
import { as, mountWithGame, seatedGame } from "../../helpers/game.ts";
import { ALICE, fakeAccountApi, signIn } from "../../helpers/account.ts";
import { useAccountStore } from "@/stores/account";

// App Settings [Q] (#240, #309): tabs of settings along the bottom, and
// nothing else: the storyteller's actions are in the cog menu (#332).

vi.mock("@/game/landing.ts", async (importOriginal) => ({
  ...(await importOriginal()),
  showsLanding: () => false,
}));

const live = vi.hoisted(() => ({ state: null, leave: null, shareUrl: null }));
vi.mock("@/game/session.ts", () => ({
  useSession: () => ({
    state: live.state,
    host: vi.fn(),
    join: vi.fn(),
    leave: live.leave,
    shareUrl: live.shareUrl,
  }),
}));

const hosting = (extra = {}) => ({
  mode: "remote",
  sessionId: "mygame",
  role: "storyteller",
  connected: true,
  reconnecting: false,
  ping: null,
  error: null,
  ...extra,
});

beforeEach(() => {
  live.state = ref(hosting());
  live.leave = vi.fn().mockResolvedValue(undefined);
  live.shareUrl = vi.fn(() => null);
});

const mountSettings = async ({
  signedIn = true,
  tab = "general",
  ...options
} = {}) => {
  fakeAccountApi({ signedIn: signedIn ? ALICE : null });
  const mounted = mountWithGame(SettingsModal, {
    state: seatedGame(),
    ...options,
  });
  if (signedIn) signIn();
  mounted.ui.openSettings(tab);
  await nextTick();
  return { ...mounted, account: useAccountStore() };
};

const flush = () => new Promise((r) => setTimeout(r));

const item = (wrapper, text) =>
  wrapper.findAll("li").find((li) => li.text().includes(text));

const clickItem = async (wrapper, text) => {
  const li = item(wrapper, text);
  expect(li, `settings item "${text}"`).toBeTruthy();
  await li.find(".item").trigger("click");
  await flush();
};

/** Click a tab in the strip; resolves once its panel shows. */
const showTab = async (wrapper, name) => {
  await wrapper.find(`[data-test="settings-tab-${name}"]`).trigger("click");
  await nextTick();
  expect(wrapper.find(`[data-test="settings-panel-${name}"]`).exists()).toBe(
    true,
  );
};

describe("Settings: the grimoire", () => {
  it("toggles UI preferences through the UI store", async () => {
    const { wrapper, ui } = await mountSettings();
    await clickItem(wrapper, "Use Unofficial Art");
    expect(ui.isArtUnofficial).toBe(true);
    // "Show Animations" and "Sound Effects" are the old flags, inverted
    await clickItem(wrapper, "Show Animations");
    expect(ui.isStatic).toBe(true);
    await clickItem(wrapper, "Sound Effects");
    expect(ui.isMuted).toBe(true);
    await showTab(wrapper, "game");
    await clickItem(wrapper, "Hide Grimoire");
    expect(ui.isPublic).toBe(true);
    await clickItem(wrapper, "Night Order on the Seats");
    expect(ui.isNightOrder).toBe(false);
    await clickItem(wrapper, "Show App Tutorial Steps");
    expect(ui.isTutorialHidden).toBe(true);
    await showTab(wrapper, "advanced");
    await clickItem(wrapper, "Mock Assignments");
    expect(ui.isMockAssignmentsAllowed).toBe(true);
  });

  it("zooms and sets the background", async () => {
    const { wrapper, ui } = await mountSettings();
    const [out, inn] = item(wrapper, "Zoom").findAll("button");
    await inn.trigger("click");
    expect(ui.zoom).toBe(1);
    await out.trigger("click");
    await out.trigger("click");
    expect(ui.zoom).toBe(-1);

    vi.spyOn(dialog, "prompt").mockResolvedValue("https://x.test/bg.png");
    await clickItem(wrapper, "Background Image");
    expect(ui.background).toBe("https://x.test/bg.png");
  });

  it("steps the camera and token sizes on their own, within their ranges (#279)", async () => {
    localStorage.clear();
    const { wrapper, ui } = await mountSettings();
    const button = (id) => wrapper.find(`[data-test="${id}"]`);
    const value = (id) => wrapper.find(`[data-test="${id}-value"]`).text();
    expect(value("camera-size")).toBe("100%");
    expect(value("token-size")).toBe("100%");
    for (const id of [
      "camera-size-up",
      "camera-size-down",
      "token-size-up",
      "token-size-down",
    ]) {
      expect(button(id).element.tagName).toBe("BUTTON");
      expect(button(id).attributes("aria-label")).toBeTruthy();
    }

    await button("camera-size-up").trigger("click");
    expect(ui.cameraSize).toBe(110);
    expect(ui.tokenSize).toBe(100);
    expect(value("camera-size")).toBe("110%");
    await button("token-size-down").trigger("click");
    await button("token-size-down").trigger("click");
    expect(ui.tokenSize).toBe(80);
    expect(ui.cameraSize).toBe(110);
    expect(value("token-size")).toBe("80%");

    // the ends of the range disable their button
    for (let i = 0; i < 10; i++)
      await button("camera-size-up").trigger("click");
    expect(ui.cameraSize).toBe(150);
    expect(button("camera-size-up").attributes("disabled")).toBeDefined();
    expect(button("camera-size-down").attributes("disabled")).toBeUndefined();
    for (let i = 0; i < 10; i++) {
      await button("token-size-down").trigger("click");
    }
    expect(ui.tokenSize).toBe(60);
    expect(button("token-size-down").attributes("disabled")).toBeDefined();
    localStorage.clear();
  });

  it("asks before allowing custom images, on a custom script only", async () => {
    const { wrapper, client, ui } = await mountSettings();
    expect(item(wrapper, "Show Custom Images")).toBeUndefined();
    client.act(as("st"), {
      type: "loadScript",
      roles: [{ id: "mine", name: "Mine", team: "townsfolk", ability: "x" }],
      meta: { name: "Custom" },
    });
    await nextTick();
    const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(true);
    await clickItem(wrapper, "Show Custom Images");
    expect(confirm).toHaveBeenCalled();
    expect(ui.isImageOptIn).toBe(true);
  });

  it("lets players show the night order tabs, and anyone reset the layout", async () => {
    const player = await mountSettings({ me: "p1", tab: "game" });
    const toggle = player.wrapper.find('[data-test="show-night-orders"]');
    expect(player.layout.state.showNightOrders).toBe(false);
    await toggle.trigger("click");
    expect(player.layout.state.showNightOrders).toBe(true);
    player.layout.state.left = "voice";
    await showTab(player.wrapper, "general");
    await player.wrapper.find('[data-test="reset-layout"]').trigger("click");
    expect(player.layout.state.left).toBe("text");
    // the setting stays
    expect(player.layout.state.showNightOrders).toBe(true);
    // storytellers always have them: no setting
    const storyteller = await mountSettings({ tab: "game" });
    expect(
      storyteller.wrapper.find('[data-test="show-night-orders"]').exists(),
    ).toBe(false);
  });
});

describe("Settings: only settings (#332)", () => {
  it("shows the account; the session and the storyteller's actions are elsewhere", async () => {
    live.state = ref(hosting({ ping: 42 }));
    const { wrapper } = await mountSettings({ tab: "user" });
    expect(item(wrapper, "Signed in as").text()).toContain("Alice");
    // the wifi icon's Session panel has the id and delay; the cog menu
    // has the actions
    await showTab(wrapper, "game");
    for (const text of [
      "Hosting",
      "Delay to Players",
      "42ms",
      "mygame",
      "Copy Player Link",
      "Secret Vote",
      "Voting Twice",
      "End Game",
      "Lower All Hands",
      "Storytellers",
    ]) {
      expect(wrapper.text(), text).not.toContain(text);
    }
    await showTab(wrapper, "advanced");
    for (const text of ["Reference Sheet", "Game State JSON", "Source Code"]) {
      expect(wrapper.text(), text).not.toContain(text);
    }
  });

  it("shows a player no Playing section", async () => {
    live.state = ref(hosting({ role: "player", ping: 80 }));
    const { wrapper } = await mountSettings({ me: "p1", tab: "game" });
    expect(wrapper.text()).not.toContain("Playing");
    expect(wrapper.text()).not.toContain("Delay to Host");
  });
});
