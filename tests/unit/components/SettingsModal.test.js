import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";
import App from "@/App.vue";
import Menu from "@/components/Menu.vue";
import SettingsModal from "@/components/modals/SettingsModal.vue";
import TownInfo from "@/components/TownInfo.vue";
import { dialog, state as dialogs } from "@/utils/dialog";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";
import { ALICE, fakeAccountApi, signIn } from "../../helpers/account.ts";
import { useAccountStore } from "@/stores/account";

// Settings [Q] (#240): everything the cog menu held before that its three
// lists don't.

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

const mountSettings = async ({ signedIn = true, ...options } = {}) => {
  fakeAccountApi({ signedIn: signedIn ? ALICE : null });
  const mounted = mountWithGame(SettingsModal, {
    state: seatedGame(),
    ...options,
  });
  if (signedIn) signIn();
  mounted.ui.toggleModal("settings");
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

const pub = (client) => client.view.value.public;

describe("Settings: the grimoire", () => {
  it("toggles UI preferences through the UI store", async () => {
    const { wrapper, ui } = await mountSettings();
    await clickItem(wrapper, "Hide Grimoire");
    expect(ui.isPublic).toBe(true);
    await clickItem(wrapper, "Night Order on the Seats");
    expect(ui.isNightOrder).toBe(false);
    await clickItem(wrapper, "Use Unofficial Art");
    expect(ui.isArtUnofficial).toBe(true);
    await clickItem(wrapper, "Disable Animations");
    expect(ui.isStatic).toBe(true);
    await clickItem(wrapper, "Mute Sounds");
    expect(ui.isMuted).toBe(true);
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
    const player = await mountSettings({ me: "p1" });
    const toggle = player.wrapper.find('[data-test="show-night-orders"]');
    expect(player.layout.state.showNightOrders).toBe(false);
    await toggle.trigger("click");
    expect(player.layout.state.showNightOrders).toBe(true);
    player.layout.state.left = "voice";
    await player.wrapper.find('[data-test="reset-layout"]').trigger("click");
    expect(player.layout.state.left).toBe("text");
    // the setting stays
    expect(player.layout.state.showNightOrders).toBe(true);
    // storytellers always have them: no setting
    const storyteller = await mountSettings();
    expect(
      storyteller.wrapper.find('[data-test="show-night-orders"]').exists(),
    ).toBe(false);
  });

  it("opens the reference sheet and the game state", async () => {
    const { wrapper, ui } = await mountSettings();
    await clickItem(wrapper, "Reference Sheet");
    expect(ui.modals.reference).toBe(true);
    ui.toggleModal("settings");
    await nextTick();
    await clickItem(wrapper, "Game State JSON");
    expect(ui.modals.gameState).toBe(true);
  });
});

describe("Settings: the seats", () => {
  it("adds and removes empty seats with the stepper, without names", async () => {
    const prompt = vi.spyOn(dialog, "prompt");
    const { wrapper, client } = await mountSettings();
    const step = async (which) => {
      await wrapper.find(`[data-test=${which}-seat]`).trigger("click");
      await flush();
    };
    expect(wrapper.find("[data-test=seat-count] .count").text()).toBe("4");
    for (let i = 0; i < 3; i++) await step("add");
    expect(pub(client).seats).toHaveLength(7);
    expect(pub(client).seatsById.s7.label).toBe("");
    // "-" removes the last empty seat each time, never an occupied one
    for (let i = 0; i < 5; i++) await step("remove");
    expect(pub(client).seats).toEqual(["s1", "s2", "s3"]);
    expect(wrapper.find("[data-test=remove-seat]").classes("disabled")).toBe(
      true,
    );
    expect(prompt).not.toHaveBeenCalled();
    expect(dialogs.toasts).toEqual([]);
  });

  it("lowers every raised hand", async () => {
    let state = seatedGame();
    for (const seat of ["s1", "s3"]) {
      state = must(state, as("st"), { type: "raiseHand", seat, raised: true });
    }
    const { wrapper, client } = await mountSettings({ state });
    await clickItem(wrapper, "Lower All Hands");
    const { seatsById } = pub(client);
    expect(Object.values(seatsById).some((s) => s.handRaised)).toBe(false);
  });

  it("randomizes the seating after a confirmation", async () => {
    vi.spyOn(dialog, "confirm").mockResolvedValue(true);
    vi.spyOn(Math, "random").mockReturnValue(0);
    const { wrapper, client } = await mountSettings();
    const before = [...pub(client).seats];
    await clickItem(wrapper, "Randomize Seats");
    const after = pub(client).seats;
    expect([...after].sort()).toEqual([...before].sort());
    expect(after).not.toEqual(before);
    vi.restoreAllMocks();
  });

  it("removes all seats, the nomination and the bluffs", async () => {
    let state = must(seatedGame(), as("st"), {
      type: "setBluff",
      index: 1,
      roleId: "imp",
    });
    state = must(state, as("st"), {
      type: "nominate",
      nominator: "s1",
      nominee: "s2",
    });
    vi.spyOn(dialog, "confirm").mockResolvedValue(true);
    const { wrapper, client } = await mountSettings({ state });
    await clickItem(wrapper, "Remove All Seats");
    expect(pub(client).seats).toEqual([]);
    expect(pub(client).nomination).toBeNull();
    expect(client.view.value.grimoire.bluffs).toEqual([null, null, null]);
  });

  it("is the storyteller's only", async () => {
    const { wrapper } = await mountSettings({ me: "p1" });
    expect(wrapper.find("[data-test=seat-count]").exists()).toBe(false);
    expect(item(wrapper, "Secret Vote")).toBeUndefined();
  });
});

describe("Settings: the session", () => {
  it("shows the account, session id and delay", async () => {
    live.state = ref(hosting({ ping: 42 }));
    const { wrapper } = await mountSettings();
    expect(item(wrapper, "Signed in as").text()).toContain("Alice");
    expect(wrapper.text()).toContain("Hosting");
    expect(wrapper.text()).toContain("Delay to Players");
    expect(wrapper.text()).toContain("42ms");
    expect(wrapper.text()).toContain("mygame");
  });

  it("shows a player the delay to the host", async () => {
    live.state = ref(hosting({ role: "player", ping: 80 }));
    const { wrapper } = await mountSettings({ me: "p1" });
    expect(wrapper.text()).toContain("Playing");
    expect(wrapper.text()).toContain("Delay to Host");
  });

  it("toggles the secret vote and voting twice", async () => {
    const { wrapper, client } = await mountSettings();
    await clickItem(wrapper, "Secret Vote");
    expect(pub(client).settings.secretVote).toBe(true);
    await clickItem(wrapper, "Voting Twice");
    expect(pub(client).settings.twoVotesEnabled).toBe(true);
  });

  it("takes two votes away from every seat when voting twice is turned off", async () => {
    let state = must(seatedGame(), as("st"), {
      type: "setSetting",
      key: "twoVotesEnabled",
      value: true,
    });
    state = must(state, as("st"), {
      type: "setTwoVotes",
      seat: "s2",
      hasTwoVotes: true,
    });
    const { wrapper, client } = await mountSettings({ state });
    await clickItem(wrapper, "Voting Twice");
    expect(pub(client).settings.twoVotesEnabled).toBe(false);
    expect(pub(client).seatsById.s2.hasTwoVotes).toBe(false);
  });

  it("sends characters, highlighting the seats for two seconds", async () => {
    let state = must(seatedGame(), as("st"), {
      type: "addNpc",
      roleId: "gardener",
    });
    state = must(state, as("st"), {
      type: "assignRole",
      seat: "s1",
      roleId: "imp",
    });
    vi.spyOn(dialog, "confirm").mockResolvedValue(true);
    const { wrapper, client, ui } = await mountSettings({ state });
    vi.useFakeTimers();
    item(wrapper, "Send Characters").find(".item").trigger("click");
    await vi.advanceTimersByTimeAsync(0);
    expect(client.view.value.told.p1).toEqual({ roleId: "imp" });
    expect(ui.isRolesDistributed).toBe(true);
    await vi.advanceTimersByTimeAsync(2000);
    expect(ui.isRolesDistributed).toBe(false);
    vi.useRealTimers();
  });
});

describe("Settings: ending a game", () => {
  it("ends the game for the side picked, after a confirmation", async () => {
    const { wrapper, client } = await mountSettings();
    const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(true);
    await clickItem(wrapper, "End Game: Evil Wins");
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Evil"));
    expect(pub(client).result).toEqual({ winner: "evil" });
    expect(item(wrapper, "End Game: Good Wins")).toBeUndefined();
    expect(item(wrapper, "New Game")).toBeTruthy();
  });

  it("does nothing when the confirmation is declined", async () => {
    const { wrapper, client } = await mountSettings();
    vi.spyOn(dialog, "confirm").mockResolvedValue(false);
    await clickItem(wrapper, "End Game: Good Wins");
    expect(pub(client).result).toBeNull();
  });

  it("starts a new game after the result, clearing it", async () => {
    const { wrapper, client } = await mountSettings();
    vi.spyOn(dialog, "confirm").mockResolvedValue(true);
    await clickItem(wrapper, "End Game: Good Wins");
    await clickItem(wrapper, "New Game");
    expect(pub(client).result).toBeNull();
    expect(item(wrapper, "End Game: Good Wins")).toBeTruthy();
  });

  it("shows the result in the town info, and clears it for a new game", async () => {
    vi.spyOn(dialog, "confirm").mockResolvedValue(true);
    fakeAccountApi({ signedIn: ALICE });
    const { wrapper, ui } = mountWithGame(App, {
      state: seatedGame(),
      mount: {
        global: { stubs: { Vote: { template: "<div class='vote'/>" } } },
      },
    });
    // the menu, settings and town info load on demand
    await vi.waitFor(() => {
      expect(wrapper.findComponent(Menu).exists()).toBe(true);
      expect(wrapper.findComponent(TownInfo).exists()).toBe(true);
    });
    await wrapper.find("#app").trigger("keyup", { key: "q" });
    await vi.waitFor(() =>
      expect(wrapper.findComponent(SettingsModal).exists()).toBe(true),
    );
    expect(ui.modals.settings).toBe(true);
    await nextTick();
    const settings = wrapper.findComponent(SettingsModal);
    expect(wrapper.find('[data-test="game-result"]').exists()).toBe(false);
    await clickItem(settings, "End Game: Evil Wins");
    expect(wrapper.find('[data-test="game-result"]').text()).toContain(
      "Evil wins",
    );
    await clickItem(settings, "New Game");
    expect(wrapper.find('[data-test="game-result"]').exists()).toBe(false);
  });
});
