import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";
import App from "@/App.vue";
import Menu from "@/components/Menu.vue";
import TownInfo from "@/components/TownInfo.vue";
import { dialog, state as dialogs } from "@/utils/dialog";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";
import { ALICE, fakeAccountApi, signIn } from "../../helpers/account.ts";
import { useAccountStore } from "@/stores/account";

// the app opens on the landing page unless a live game is open; these tests
// drive the game itself
vi.mock("@/game/landing.ts", async (importOriginal) => ({
  ...(await importOriginal()),
  showsLanding: () => false,
}));

// The live session is another agent's work: Menu codes against the contract.
const live = vi.hoisted(() => ({
  state: null,
  host: null,
  join: null,
  leave: null,
  shareUrl: null,
}));
vi.mock("@/game/session.ts", () => ({
  useSession: () => ({
    state: live.state,
    host: live.host,
    join: live.join,
    leave: live.leave,
    shareUrl: live.shareUrl,
  }),
}));

const localSession = () => ({
  mode: "local",
  sessionId: null,
  role: null,
  connected: false,
  reconnecting: false,
  ping: null,
  error: null,
});

/** The menu only shows in a live game (the landing page is shown otherwise). */
const hosting = () => ({
  ...localSession(),
  mode: "remote",
  sessionId: "mygame",
  role: "storyteller",
  connected: true,
});

beforeEach(() => {
  live.state = ref(hosting());
  live.host = vi.fn().mockResolvedValue(undefined);
  live.join = vi.fn().mockResolvedValue(undefined);
  live.leave = vi.fn().mockResolvedValue(undefined);
  live.shareUrl = vi.fn(() => null);
});

/** The menu, signed in to an account unless `signedIn: false`. */
const mountMenu = ({ signedIn = true, ...options } = {}) => {
  fakeAccountApi({ signedIn: signedIn ? ALICE : null });
  const mounted = mountWithGame(Menu, { state: seatedGame(), ...options });
  if (signedIn) signIn();
  return { ...mounted, account: useAccountStore() };
};

const item = (wrapper, text) =>
  wrapper.findAll("li").find((li) => li.text().includes(text));

const clickItem = async (wrapper, tab, text) => {
  wrapper.vm.tab = tab;
  await nextTick();
  const li = item(wrapper, text);
  expect(li, `menu item "${text}"`).toBeTruthy();
  // the entry's button (or link) fills the row
  await li.find(".item").trigger("click");
  await new Promise((r) => setTimeout(r));
};

const pub = (client) => client.view.value.public;

describe("Menu: grimoire tab", () => {
  it("toggles day and night, clearing the block at nightfall", async () => {
    const state = must(seatedGame(), as("st"), {
      type: "markSeat",
      seat: "s2",
    });
    const { wrapper, client } = mountMenu({ state });
    await clickItem(wrapper, "grimoire", "Switch to Night");
    expect(pub(client).phase.time).toBe("night");
    expect(pub(client).markedSeat).toBeNull();
    expect(item(wrapper, "Switch to Day")).toBeTruthy();
    await clickItem(wrapper, "grimoire", "Switch to Day");
    expect(pub(client).phase.time).toBe("day");
  });

  it("toggles UI preferences through the UI store", async () => {
    const { wrapper, ui } = mountMenu();
    await clickItem(wrapper, "grimoire", "Hide");
    expect(ui.isPublic).toBe(true);
    await clickItem(wrapper, "grimoire", "Night Order");
    expect(ui.isNightOrder).toBe(false);
    await clickItem(wrapper, "grimoire", "Use Unofficial Art");
    expect(ui.isArtUnofficial).toBe(true);
    await clickItem(wrapper, "grimoire", "Disable Animations");
    expect(ui.isStatic).toBe(true);
    await clickItem(wrapper, "grimoire", "Mute Sounds");
    expect(ui.isMuted).toBe(true);
    wrapper.vm.tab = "help";
    await nextTick();
    await clickItem(wrapper, "help", "Mock Assignments");
    expect(ui.isMockAssignmentsAllowed).toBe(true);
  });

  it("zooms and sets the background", async () => {
    const { wrapper, ui } = mountMenu();
    await nextTick();
    const [out, inn] = item(wrapper, "Zoom").findAll("button");
    await inn.trigger("click");
    expect(ui.zoom).toBe(1);
    await out.trigger("click");
    await out.trigger("click");
    expect(ui.zoom).toBe(-1);

    vi.spyOn(dialog, "prompt").mockResolvedValue("https://x.test/bg.png");
    await clickItem(wrapper, "grimoire", "Background Image");
    expect(ui.background).toBe("https://x.test/bg.png");
  });

  it("asks before allowing custom images, on a custom script only", async () => {
    const { wrapper, client, ui } = mountMenu();
    expect(item(wrapper, "Show Custom Images")).toBeUndefined();
    client.act(as("st"), {
      type: "loadScript",
      roles: [{ id: "mine", name: "Mine", team: "townsfolk", ability: "x" }],
      meta: { name: "Custom" },
    });
    await nextTick();
    const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(true);
    await clickItem(wrapper, "grimoire", "Show Custom Images");
    expect(confirm).toHaveBeenCalled();
    expect(ui.isImageOptIn).toBe(true);
  });

  it("opens and closes the menu", async () => {
    const { wrapper, ui } = mountMenu();
    await wrapper.find('[data-test="menu-toggle"]').trigger("click");
    expect(ui.isMenuOpen).toBe(true);
  });

  it("hides storyteller items from a player", async () => {
    const { wrapper } = mountMenu({ me: "p1" });
    expect(item(wrapper, "Switch to Night")).toBeUndefined();
    expect(wrapper.findAll(".tabs button")).toHaveLength(4);
  });
});

describe("Menu: players tab", () => {
  it("adds and removes empty seats with the stepper, without names", async () => {
    const prompt = vi.spyOn(dialog, "prompt");
    const { wrapper, client } = mountMenu();
    wrapper.vm.tab = "players";
    await nextTick();
    const step = async (which) => {
      await wrapper.find(`[data-test=${which}-seat]`).trigger("click");
      await new Promise((r) => setTimeout(r));
    };
    expect(wrapper.find("[data-test=seat-count] .count").text()).toBe("4");
    for (let i = 0; i < 3; i++) await step("add");
    expect(pub(client).seats).toEqual([
      "s1",
      "s2",
      "s3",
      "s4",
      "s5",
      "s6",
      "s7",
    ]);
    expect(pub(client).seatsById.s7.label).toBe("");
    expect(wrapper.find("[data-test=seat-count] .count").text()).toBe("7");
    // "-" removes the last empty seat each time, never an occupied one
    for (let i = 0; i < 5; i++) await step("remove");
    expect(pub(client).seats).toEqual(["s1", "s2", "s3"]);
    expect(wrapper.find("[data-test=remove-seat]").classes("disabled")).toBe(
      true,
    );
    expect(prompt).not.toHaveBeenCalled();
    expect(dialogs.toasts).toEqual([]);
  });

  it("adds an empty seat with no name prompt on [A]", async () => {
    const prompt = vi.spyOn(dialog, "prompt");
    fakeAccountApi({ signedIn: ALICE });
    const { wrapper: app, client } = mountWithGame(App, {
      state: seatedGame(),
      mount: {
        global: { stubs: { Vote: { template: "<div class='vote'/>" } } },
      },
    });
    signIn();
    // the menu loads on demand
    await vi.waitFor(() => expect(app.findComponent(Menu).exists()).toBe(true));
    const wrapper = app.findComponent(Menu);
    wrapper.vm.tab = "players";
    await nextTick();
    expect(item(wrapper, "Add Named Seat")).toBeUndefined();
    await app.find("#app").trigger("keyup", { key: "a" });
    await new Promise((r) => setTimeout(r));
    expect(prompt).not.toHaveBeenCalled();
    expect(pub(client).seats).toHaveLength(5);
    expect(pub(client).seatsById.s5.label).toBe("");
  });

  it("lowers every raised hand", async () => {
    let state = seatedGame();
    for (const seat of ["s1", "s3"]) {
      state = must(state, as("st"), { type: "raiseHand", seat, raised: true });
    }
    const { wrapper, client } = mountMenu({ state });
    await clickItem(wrapper, "players", "Lower All Hands");
    const { seatsById } = pub(client);
    expect(Object.values(seatsById).some((s) => s.handRaised)).toBe(false);
  });

  it("randomizes the seating after a confirmation", async () => {
    vi.spyOn(dialog, "confirm").mockResolvedValue(true);
    vi.spyOn(Math, "random").mockReturnValue(0);
    const { wrapper, client } = mountMenu();
    const before = [...pub(client).seats];
    await clickItem(wrapper, "players", "Randomize");
    const after = pub(client).seats;
    expect([...after].sort()).toEqual([...before].sort());
    expect(after).not.toEqual(before);
    vi.restoreAllMocks();
  });

  it("keeps the seating when randomizing is declined", async () => {
    vi.spyOn(dialog, "confirm").mockResolvedValue(false);
    const { wrapper, client } = mountMenu();
    const before = [...pub(client).seats];
    await clickItem(wrapper, "players", "Randomize");
    expect(pub(client).seats).toEqual(before);
  });

  it("removes all seats, the nomination and the bluffs", async () => {
    let state = seatedGame();
    state = must(state, as("st"), {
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
    const { wrapper, client } = mountMenu({ state });
    await clickItem(wrapper, "players", "Remove All");
    expect(pub(client).seats).toEqual([]);
    expect(pub(client).nomination).toBeNull();
    expect(client.view.value.grimoire.bluffs).toEqual([null, null, null]);
  });
});

describe("Menu: characters tab", () => {
  it("opens the script and role modals", async () => {
    let state = seatedGame();
    state = must(state, as("st"), { type: "addSeats", count: 1 });
    const { wrapper, ui } = mountMenu({ state });
    await clickItem(wrapper, "characters", "Select Edition");
    expect(ui.modals.edition).toBe(true);
    await clickItem(wrapper, "characters", "Choose & Assign");
    expect(ui.modals.roles).toBe(true);
    await clickItem(wrapper, "characters", "Add NPCs");
    expect(ui.modals.npc).toBe(true);
  });

  it("clears every role after a confirmation", async () => {
    const state = must(seatedGame(), as("st"), {
      type: "assignRole",
      seat: "s1",
      roleId: "imp",
    });
    vi.spyOn(dialog, "confirm").mockResolvedValue(true);
    const { wrapper, client } = mountMenu({ state });
    expect(client.view.value.grimoire.roles.s1).toBeTruthy();
    await clickItem(wrapper, "characters", "Clear All");
    expect(client.view.value.grimoire.roles).toEqual({});
  });

  // ported from tests/unit/store/players.test.js (clearRoles as a spectator)
  it("clears a player's own guesses but keeps their notes", async () => {
    const state = must(seatedGame(), as("p1"), {
      type: "saveNotebook",
      notebook: {
        roles: { s2: "imp" },
        reminders: { s2: [{ roleId: "imp", text: "Dead" }] },
        alignments: { s2: 1 },
        bluffs: ["chef"],
        notes: "suspicious",
      },
    });
    const { wrapper, client } = mountMenu({ state, me: "p1" });
    await clickItem(wrapper, "characters", "Clear All");
    expect(client.view.value.notebook).toEqual({
      roles: {},
      reminders: {},
      alignments: {},
      bluffs: [],
      notes: "suspicious",
    });
  });
});

describe("Menu: the account", () => {
  it("shows who is signed in; signing out leaves the game with signed_out", async () => {
    const { wrapper, account } = mountMenu();
    wrapper.vm.tab = "session";
    await nextTick();
    expect(item(wrapper, "Signed in as").text()).toContain("Alice");
    await clickItem(wrapper, "session", "Sign Out");
    expect(account.signedIn).toBe(false);
    expect(live.leave).toHaveBeenCalledWith("signed_out");
  });
});

describe("Menu: session tab", () => {
  describe("while hosting", () => {
    beforeEach(() => {
      live.state = ref({ ...hosting(), ping: 42 });
    });

    it("renders the session id, ping and other players", async () => {
      const { wrapper } = mountMenu();
      wrapper.vm.tab = "session";
      await nextTick();
      expect(wrapper.find(".session").exists()).toBe(true);
      expect(wrapper.find(".session").attributes("title")).toContain(
        "(42ms latency)",
      );
      expect(wrapper.text()).toContain("Hosting");
      expect(wrapper.text()).toContain("Delay to Players");
      expect(wrapper.text()).toContain("42ms");
      expect(wrapper.text()).toContain("mygame");
    });

    it("counts everyone connected, the viewer included, beside the connection icon", async () => {
      // the fixture has p1..p3 and a spectator connected; drop p1
      const state = must(
        seatedGame(),
        { kind: "system" },
        { type: "setConnected", member: "p1", connected: false },
      );
      const { wrapper } = mountMenu({ state });
      expect(wrapper.find('[data-test="connected-count"]').text()).toBe("4");
      expect(wrapper.find(".session").attributes("title")).toContain(
        "4 people connected",
      );
    });

    it("lets players show the night order tabs, and anyone reset the layout", async () => {
      const player = mountMenu({ me: "p1" });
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
      const storyteller = mountMenu();
      expect(
        storyteller.wrapper.find('[data-test="show-night-orders"]').exists(),
      ).toBe(false);
    });

    it("leaves the session after a confirmation", async () => {
      vi.spyOn(dialog, "confirm").mockResolvedValue(true);
      const { wrapper } = mountMenu();
      await clickItem(wrapper, "session", "Leave Session");
      expect(live.leave).toHaveBeenCalled();
    });

    it("stays in the session when leaving is declined", async () => {
      vi.spyOn(dialog, "confirm").mockResolvedValue(false);
      const { wrapper } = mountMenu();
      await clickItem(wrapper, "session", "Leave Session");
      expect(live.leave).not.toHaveBeenCalled();
    });

    it("toggles the secret vote and voting twice", async () => {
      const { wrapper, client } = mountMenu();
      await clickItem(wrapper, "session", "Secret Vote");
      expect(pub(client).settings.secretVote).toBe(true);
      await clickItem(wrapper, "session", "Voting Twice");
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
      const { wrapper, client } = mountMenu({ state });
      await clickItem(wrapper, "session", "Voting Twice");
      expect(pub(client).settings.twoVotesEnabled).toBe(false);
      expect(pub(client).seatsById.s2.hasTwoVotes).toBe(false);
    });

    it("opens the vote history from the summary and the menu", async () => {
      let state = must(seatedGame(), as("st"), {
        type: "nominate",
        nominator: "s1",
        nominee: "s2",
      });
      state = must(state, as("st"), {
        type: "endNomination",
        record: true,
      });
      const { wrapper, ui } = mountMenu({ state });
      const summary = wrapper.find(".nomlog-summary");
      expect(summary.text()).toBe("1");
      await summary.trigger("click");
      expect(ui.modals.voteHistory).toBe(true);
      await clickItem(wrapper, "session", "Vote History");
      expect(ui.modals.voteHistory).toBe(false);
    });

    it("sends characters, highlighting the seats for two seconds", async () => {
      vi.useFakeTimers();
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
      const { wrapper, client, ui } = mountMenu({ state });
      wrapper.vm.tab = "session";
      await nextTick();
      item(wrapper, "Send Characters").find(".item").trigger("click");
      await vi.advanceTimersByTimeAsync(0);
      expect(client.view.value.told.p1).toEqual({ roleId: "imp" });
      expect(ui.isRolesDistributed).toBe(true);
      await vi.advanceTimersByTimeAsync(2000);
      expect(ui.isRolesDistributed).toBe(false);
      vi.useRealTimers();
    });
  });

  describe("as a joined player", () => {
    it("shows the delay to the host and no storyteller items", async () => {
      live.state = ref({
        ...localSession(),
        mode: "remote",
        sessionId: "mygame",
        role: "player",
        connected: true,
        ping: 80,
      });
      const { wrapper } = mountMenu({ me: "p1" });
      wrapper.vm.tab = "session";
      await nextTick();
      expect(wrapper.text()).toContain("Playing");
      expect(wrapper.text()).toContain("Delay to Host");
      expect(item(wrapper, "Secret Vote")).toBeUndefined();
      expect(wrapper.find(".nomlog-summary").isVisible()).toBe(false);
    });
  });
});

describe("App: shortcuts in a live game (#166)", () => {
  it("[J] and [H] don't offer to leave the game, or host one", async () => {
    live.state = ref({
      ...localSession(),
      mode: "remote",
      sessionId: "mygame",
      role: "storyteller",
      connected: true,
    });
    fakeAccountApi({ signedIn: ALICE });
    const { wrapper } = mountWithGame(App, {
      state: seatedGame(),
      mount: {
        global: { stubs: { Vote: { template: "<div class='vote'/>" } } },
      },
    });
    signIn();
    for (const key of ["j", "h"]) {
      await wrapper.find("#app").trigger("keyup", { key });
      await new Promise((r) => setTimeout(r));
    }
    expect(dialogs.queue).toEqual([]);
    expect(live.leave).not.toHaveBeenCalled();
    expect(live.host).not.toHaveBeenCalled();
  });
});

describe("Menu: help tab", () => {
  it("opens the reference, night order and game state modals", async () => {
    const { wrapper, ui } = mountMenu();
    await clickItem(wrapper, "help", "Reference Sheet");
    expect(ui.modals.reference).toBe(true);
    await clickItem(wrapper, "help", "Night Order Sheet");
    expect(ui.modals.nightOrder).toBe(true);
    await clickItem(wrapper, "help", "Game State JSON");
    expect(ui.modals.gameState).toBe(true);
  });
});

describe("Menu: ending a game", () => {
  it("ends the game for the side picked, after a confirmation", async () => {
    const { wrapper, client } = mountMenu();
    const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(true);
    await clickItem(wrapper, "session", "End Game: Evil Wins");
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Evil"));
    expect(pub(client).result).toEqual({ winner: "evil" });
    expect(item(wrapper, "End Game: Good Wins")).toBeUndefined();
    expect(item(wrapper, "New Game")).toBeTruthy();
  });

  it("does nothing when the confirmation is declined", async () => {
    const { wrapper, client } = mountMenu();
    vi.spyOn(dialog, "confirm").mockResolvedValue(false);
    await clickItem(wrapper, "session", "End Game: Good Wins");
    expect(pub(client).result).toBeNull();
  });

  it("starts a new game after the result, clearing it", async () => {
    const { wrapper, client } = mountMenu();
    vi.spyOn(dialog, "confirm").mockResolvedValue(true);
    await clickItem(wrapper, "session", "End Game: Good Wins");
    await clickItem(wrapper, "session", "New Game");
    expect(pub(client).result).toBeNull();
    expect(item(wrapper, "End Game: Good Wins")).toBeTruthy();
  });

  it("is offered in the session tab, not the grimoire tab", async () => {
    const { wrapper } = mountMenu();
    wrapper.vm.tab = "grimoire";
    await nextTick();
    expect(item(wrapper, "End Game")).toBeUndefined();
  });

  it("shows the result in the town info, and clears it for a new game", async () => {
    vi.spyOn(dialog, "confirm").mockResolvedValue(true);
    const { wrapper } = mountWithGame(App, {
      state: seatedGame(),
      mount: {
        global: { stubs: { Vote: { template: "<div class='vote'/>" } } },
      },
    });
    // the menu and town info load on demand
    await vi.waitFor(() => {
      expect(wrapper.findComponent(Menu).exists()).toBe(true);
      expect(wrapper.findComponent(TownInfo).exists()).toBe(true);
    });
    expect(wrapper.find('[data-test="game-result"]').exists()).toBe(false);
    const menu = wrapper.findComponent(Menu);
    await clickItem(menu, "session", "End Game: Evil Wins");
    const result = wrapper.find('[data-test="game-result"]');
    expect(result.text()).toContain("Evil wins");
    await clickItem(menu, "session", "New Game");
    expect(wrapper.find('[data-test="game-result"]').exists()).toBe(false);
  });
});
