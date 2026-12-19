import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";
import App from "@/App.vue";
import Menu from "@/components/Menu.vue";
import TownInfo from "@/components/TownInfo.vue";
import { dialog, state as dialogs } from "@/utils/dialog";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";
import { ALICE, fakeAccountApi, signIn } from "../../helpers/account.ts";
import { useAccountStore } from "@/stores/account";
import { useKeymapStore } from "@/stores/keymap";
import { COMMUNITY_URL, SOURCE_URL } from "@/utils/links";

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

const flush = () => new Promise((r) => setTimeout(r));

const openTab = async (wrapper, tab) => {
  await wrapper.find(`[data-test="menu-tab-${tab}"]`).trigger("click");
  await nextTick();
};

/** The rows the tab shows, as "label [badge]" (badge: the key, or "icon"). */
const rows = async (wrapper, tab) => {
  await openTab(wrapper, tab);
  return wrapper.findAll(".rows .item").map((b) => {
    const key = b.find("kbd");
    return `${b.find(".label").text()} [${key.exists() ? key.text() : "icon"}]`;
  });
};

const row = (wrapper, id) => wrapper.find(`[data-test="menu-item-${id}"]`);

const click = async (wrapper, tab, id) => {
  await openTab(wrapper, tab);
  const button = row(wrapper, id);
  expect(button.exists(), `menu row ${id}`).toBe(true);
  await button.trigger("click");
  await flush();
};

const pub = (client) => client.view.value.public;

describe("Menu: tabs and rows (#240)", () => {
  it("has three tabs along the bottom, New Game first", async () => {
    const { wrapper } = mountMenu();
    const tabs = wrapper.findAll(".tabs button");
    expect(tabs.map((t) => t.text())).toEqual([
      "New Game",
      "During Game",
      "App",
    ]);
    expect(tabs[0].attributes("aria-pressed")).toBe("true");
    expect(wrapper.find('[data-test="menu-title"]').text()).toBe("New Game");
    await openTab(wrapper, "app");
    expect(wrapper.find('[data-test="menu-title"]').text()).toBe("App");
  });

  it("lists the storyteller's rows with their keys", async () => {
    const { wrapper } = mountMenu();
    // the actions that were in Settings (#332) have no key by default
    expect(await rows(wrapper, "new-game")).toEqual([
      "Gather Your Players [1]",
      "Copy Player Link [icon]",
      "Select Edition [2]",
      "Add NPCs [4]",
      "Select Characters [5]",
      "Reveal Grimoire [G]",
      "End Game: Good Wins [icon]",
      "End Game: Evil Wins [icon]",
      "Clear Grimoire [icon]",
      "Storytellers [icon]",
      "Step down as Storyteller [icon]",
      "Leave Game [L]",
    ]);
    expect(await rows(wrapper, "during-game")).toEqual([
      "Request Private Chat [ENTER]",
      "Raise Hand [SPACE]",
      "Lower All Hands [icon]",
      "Show Town Square [T]",
      "Go to Night Phase [N]",
      "Character Sheet [C]",
      "Night Order Sheet [O]",
      "Vote History [V]",
      "Recall to Town Square [R]",
      "Set Timer [Z]",
      // toggles: an ON / OFF badge, no key or icon
      "Secret Vote [icon]",
      "Voting Twice [icon]",
    ]);
    expect(await rows(wrapper, "app")).toEqual([
      "Fullscreen [F11]",
      "Settings [Q]",
      "Reload App [icon]",
      "Reference Sheet [icon]",
      "Game State JSON [icon]",
      "Join Unofficial Discord [icon]",
      "Source Code [icon]",
      "Third-Party Notices [icon]",
      "Logout [icon]",
    ]);
  });

  it("takes its key badges from the keymap (#309)", async () => {
    const { wrapper } = mountMenu();
    const keymap = useKeymapStore();
    await openTab(wrapper, "during-game");
    expect(row(wrapper, "private-chat").attributes("aria-keyshortcuts")).toBe(
      "Enter",
    );
    expect(row(wrapper, "raise-hand").attributes("aria-keyshortcuts")).toBe(
      "Space",
    );
    try {
      keymap.rebind("settings", "k");
      keymap.clear("town-square");
      expect(await rows(wrapper, "app")).toContain("Settings [K]");
      expect(row(wrapper, "settings").attributes("aria-keyshortcuts")).toBe(
        "K",
      );
      // unbound: the row has no badge (and no key)
      await openTab(wrapper, "during-game");
      const square = row(wrapper, "town-square");
      expect(square.find("kbd").exists()).toBe(false);
      expect(square.attributes("aria-keyshortcuts")).toBeUndefined();
    } finally {
      keymap.resetAll();
    }
  });

  it("shows a player the same tabs without the storyteller's rows", async () => {
    const { wrapper } = mountMenu({ me: "p1" });
    expect(await rows(wrapper, "new-game")).toEqual([
      "Copy Player Link [icon]",
      "Clear Grimoire [icon]",
      "Leave Game [L]",
    ]);
    expect(await rows(wrapper, "during-game")).toEqual([
      "Request Private Chat [ENTER]",
      "Raise Hand [SPACE]",
      "Show Town Square [T]",
      "Character Sheet [C]",
      "Night Order Sheet [O]",
    ]);
    expect(await rows(wrapper, "app")).toHaveLength(9);
  });

  it("greys out the rows that aren't available", async () => {
    const { wrapper } = mountMenu();
    const disabled = (id) =>
      row(wrapper, id).attributes("disabled") !== undefined;
    await openTab(wrapper, "new-game");
    // no characters to reveal yet, and five players needed
    expect(disabled("gather")).toBe(false);
    expect(disabled("reveal")).toBe(true);
    expect(disabled("characters")).toBe(true);
    expect(disabled("edition")).toBe(false);
    await openTab(wrapper, "during-game");
    for (const id of ["recall", "vote-history"]) {
      expect(disabled(id), id).toBe(true);
    }
    // Show Town Square has landed (#243)
    expect(disabled("town-square")).toBe(false);
    // the storyteller has no seat, but a hand of their own (#277)
    expect(disabled("raise-hand")).toBe(false);
    expect(disabled("phase")).toBe(false);
    // Set Timer has landed (#245)
    expect(disabled("timer")).toBe(false);
  });

  it("Show Town Square (#243) toggles the town square view, for anyone", async () => {
    for (const me of ["st", "p1"]) {
      const { wrapper, ui, client } = mountMenu({ me });
      const before = JSON.stringify(client.view.value);
      await click(wrapper, "during-game", "town-square");
      expect(ui.isPublic, me).toBe(true);
      expect(row(wrapper, "town-square").attributes("aria-pressed")).toBe(
        "true",
      );
      await click(wrapper, "during-game", "town-square");
      expect(ui.isPublic, me).toBe(false);
      // this browser's view only: the game is untouched
      expect(JSON.stringify(client.view.value)).toBe(before);
      wrapper.unmount();
    }
  });

  it("greys Show Town Square with no seats", async () => {
    const { wrapper } = mountMenu({ state: undefined });
    await openTab(wrapper, "during-game");
    expect(row(wrapper, "town-square").attributes("disabled")).toBeDefined();
  });

  it("enables Vote History once there is a vote", async () => {
    let state = must(seatedGame(), as("st"), {
      type: "nominate",
      nominator: "s1",
      nominee: "s2",
    });
    state = must(state, as("st"), { type: "endNomination", record: true });
    const { wrapper, ui } = mountMenu({ state });
    await click(wrapper, "during-game", "vote-history");
    expect(ui.modals.voteHistory).toBe(true);
  });

  it("recalls everyone away to the town square (#244), moving nobody", async () => {
    let state = must(seatedGame(), as("st"), {
      type: "startConversation",
      with: ["p1"],
    });
    state = must(state, as("p1"), {
      type: "respondToInvite",
      invite: "i6",
      accept: true,
    });
    const { wrapper, client } = mountMenu({ state });
    const before = client.view.value.conversations;
    await click(wrapper, "during-game", "recall");
    expect(dialogs.toasts.map((t) => t.message)).toContain(
      "Everyone away from the town square was asked to come back.",
    );
    expect(client.view.value.conversations).toEqual(before);
  });

  it("opens Reveal Grimoire (#242) once there are characters, and Set Timer (#245)", async () => {
    const state = must(seatedGame(), as("st"), {
      type: "assignRole",
      seat: "s1",
      roleId: "imp",
    });
    const { wrapper, ui } = mountMenu({ state });
    await click(wrapper, "new-game", "reveal");
    expect(ui.modals.reveal).toBe(true);
    await click(wrapper, "during-game", "timer");
    expect(ui.modals.timer).toBe(true);
  });

  it("opens the edition, NPC and character modals", async () => {
    const state = must(seatedGame(), as("st"), { type: "addSeats", count: 1 });
    const { wrapper, ui } = mountMenu({ state });
    await click(wrapper, "new-game", "gather");
    expect(ui.modals.gather).toBe(true);
    await click(wrapper, "new-game", "edition");
    expect(ui.modals.edition).toBe(true);
    await click(wrapper, "new-game", "npcs");
    expect(ui.modals.npc).toBe(true);
    await click(wrapper, "new-game", "characters");
    expect(ui.modals.roles).toBe(true);
  });

  it("goes to night and back, clearing the block at nightfall", async () => {
    const state = must(seatedGame(), as("st"), {
      type: "markSeat",
      seat: "s2",
    });
    const { wrapper, client } = mountMenu({ state });
    await click(wrapper, "during-game", "phase");
    expect(pub(client).phase.time).toBe("night");
    expect(pub(client).markedSeat).toBeNull();
    expect(row(wrapper, "phase").text()).toContain("Go to Day Phase");
    await click(wrapper, "during-game", "phase");
    expect(pub(client).phase.time).toBe("day");
  });

  it("clears every role after a confirmation", async () => {
    const state = must(seatedGame(), as("st"), {
      type: "assignRole",
      seat: "s1",
      roleId: "imp",
    });
    vi.spyOn(dialog, "confirm").mockResolvedValue(true);
    const { wrapper, client } = mountMenu({ state });
    await click(wrapper, "new-game", "clear-grimoire");
    expect(client.view.value.grimoire.roles).toEqual({});
  });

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
    await click(wrapper, "new-game", "clear-grimoire");
    expect(client.view.value.notebook).toEqual({
      roles: {},
      reminders: {},
      alignments: {},
      bluffs: [],
      notes: "suspicious",
    });
  });

  it("steps down as storyteller after a confirmation", async () => {
    vi.spyOn(dialog, "confirm").mockResolvedValue(true);
    const { wrapper, client } = mountMenu();
    await click(wrapper, "new-game", "step-down");
    expect(client.view.value.me.kind).toBe("spectator");
  });

  it("leaves the game, for the person who clicks it only, after a confirmation", async () => {
    const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(false);
    const { wrapper } = mountMenu();
    await click(wrapper, "new-game", "leave");
    expect(live.leave).not.toHaveBeenCalled();
    confirm.mockResolvedValue(true);
    await click(wrapper, "new-game", "leave");
    // the session's leave: this browser goes, the game goes on
    expect(live.leave).toHaveBeenCalledWith();
  });

  it("raises a seated player's hand", async () => {
    const { wrapper, client } = mountMenu({ me: "p2" });
    await click(wrapper, "during-game", "raise-hand");
    expect(pub(client).seatsById.s2.handRaised).toBe(true);
    expect(row(wrapper, "raise-hand").text()).toContain("Lower Hand");
    expect(row(wrapper, "raise-hand").attributes("aria-pressed")).toBe("true");
  });

  it("votes with Raise Hand during a nomination (#291)", async () => {
    const state = must(seatedGame(), as("st"), {
      type: "nominate",
      nominator: "s1",
      nominee: "s3",
    });
    const { wrapper, client } = mountMenu({ me: "p2", state });
    await click(wrapper, "during-game", "raise-hand");
    expect(client.view.value.ballots.votes).toEqual({ s2: 1 });
    expect(pub(client).seatsById.s2.handRaised).toBe(false);
    expect(row(wrapper, "raise-hand").attributes("aria-pressed")).toBe("true");
    await click(wrapper, "during-game", "raise-hand");
    expect(client.view.value.ballots.votes).toEqual({ s2: 0 });
    expect(row(wrapper, "raise-hand").text()).toContain("Raise Hand");
  });

  it("steps a two-vote seat's Raise Hand through 1, 2 and 0 votes (#351)", async () => {
    let state = must(seatedGame(), as("st"), {
      type: "setBansheeKilled",
      seat: "s2",
      killed: true,
    });
    state = must(state, as("st"), {
      type: "nominate",
      nominator: "s1",
      nominee: "s3",
    });
    const { wrapper, client } = mountMenu({ me: "p2", state });
    await openTab(wrapper, "during-game");
    expect(row(wrapper, "raise-hand").text()).toContain("Raise Hand (1 vote)");
    await click(wrapper, "during-game", "raise-hand");
    expect(client.view.value.ballots.votes).toEqual({ s2: 1 });
    expect(row(wrapper, "raise-hand").text()).toContain("Raise Hand (2 votes)");
    await click(wrapper, "during-game", "raise-hand");
    expect(client.view.value.ballots.votes).toEqual({ s2: 2 });
    expect(row(wrapper, "raise-hand").text()).toContain("Lower Hand");
    await click(wrapper, "during-game", "raise-hand");
    expect(client.view.value.ballots.votes).toEqual({ s2: 0 });
  });

  it("raises and lowers a storyteller's own hand (#277)", async () => {
    const { wrapper, client } = mountMenu();
    await openTab(wrapper, "during-game");
    const hand = () => row(wrapper, "raise-hand");
    expect(hand().attributes("disabled")).toBeUndefined();
    expect(hand().attributes("aria-pressed")).toBe("false");
    await click(wrapper, "during-game", "raise-hand");
    expect(pub(client).storytellerHands).toEqual(["st"]);
    // never a seat's hand
    expect(Object.values(pub(client).seatsById).some((s) => s.handRaised)).toBe(
      false,
    );
    expect(hand().text()).toContain("Lower Hand");
    expect(hand().attributes("aria-pressed")).toBe("true");
    await click(wrapper, "during-game", "raise-hand");
    expect(pub(client).storytellerHands).toEqual([]);
    expect(hand().attributes("aria-pressed")).toBe("false");
  });

  it("has no hand to raise for a spectator, or a storyteller offline", async () => {
    const { wrapper } = mountMenu({ me: "spec" });
    await openTab(wrapper, "during-game");
    expect(row(wrapper, "raise-hand").attributes("disabled")).toBeDefined();
    live.state.value = { ...live.state.value, mode: "local" };
    const offline = mountMenu();
    await openTab(offline.wrapper, "during-game");
    expect(
      row(offline.wrapper, "raise-hand").attributes("disabled"),
    ).toBeDefined();
  });

  it("turns invite mode on and off", async () => {
    const { wrapper, ui } = mountMenu();
    await click(wrapper, "during-game", "private-chat");
    expect(ui.isInviting).toBe(true);
    expect(row(wrapper, "private-chat").attributes("aria-pressed")).toBe(
      "true",
    );
    await click(wrapper, "during-game", "private-chat");
    expect(ui.isInviting).toBe(false);
  });

  it("opens the character sheet and the night order at the right edge", async () => {
    const { wrapper, layout } = mountMenu();
    await click(wrapper, "during-game", "character-sheet");
    expect(layout.state.right).toBe("characters");
    await click(wrapper, "during-game", "night-order");
    expect(layout.state.right).toBe("firstNight");
    expect(layout.state.expanded.firstNight).toBe(false);
    await click(wrapper, "during-game", "night-order");
    expect(layout.state.right).toBe("firstNight");
    expect(layout.state.expanded.firstNight).toBe(true);
    await click(wrapper, "during-game", "night-order");
    expect(layout.state.right).toBeNull();
  });

  it("gives a player without the night order tabs the night order sheet", async () => {
    const { wrapper, ui } = mountMenu({ me: "p1" });
    await click(wrapper, "during-game", "night-order");
    expect(ui.modals.nightOrder).toBe(true);
  });

  it("opens Settings, and logs out (leaving the game with signed_out)", async () => {
    const { wrapper, ui, account } = mountMenu();
    await click(wrapper, "app", "settings");
    expect(ui.modals.settings).toBe(true);
    await click(wrapper, "app", "logout");
    expect(account.signedIn).toBe(false);
    expect(live.leave).toHaveBeenCalledWith("signed_out");
  });

  it("greys out Logout when signed out", async () => {
    const { wrapper } = mountMenu({ signedIn: false });
    await openTab(wrapper, "app");
    expect(row(wrapper, "logout").attributes("disabled")).toBeDefined();
  });

  it("opens and closes the menu", async () => {
    const { wrapper, ui } = mountMenu();
    await wrapper.find('[data-test="menu-toggle"]').trigger("click");
    expect(ui.isMenuOpen).toBe(true);
  });
});

describe("Menu: the storyteller's actions (#332, were in Settings)", () => {
  /** A toggle row's ON / OFF badge. */
  const state = (wrapper, id) =>
    row(wrapper, id).find('[data-test="menu-item-state"]').text();

  it("toggles the secret vote and voting twice, showing each one's state", async () => {
    const { wrapper, client } = mountMenu();
    await openTab(wrapper, "during-game");
    expect(state(wrapper, "secret-vote")).toBe("OFF");
    expect(row(wrapper, "secret-vote").attributes("aria-pressed")).toBe(
      "false",
    );
    await click(wrapper, "during-game", "secret-vote");
    expect(pub(client).settings.secretVote).toBe(true);
    expect(state(wrapper, "secret-vote")).toBe("ON");
    expect(row(wrapper, "secret-vote").attributes("aria-pressed")).toBe("true");
    await click(wrapper, "during-game", "two-votes");
    expect(pub(client).settings.twoVotesEnabled).toBe(true);
    expect(state(wrapper, "two-votes")).toBe("ON");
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
    await click(wrapper, "during-game", "two-votes");
    expect(pub(client).settings.twoVotesEnabled).toBe(false);
    expect(pub(client).seatsById.s2.hasTwoVotes).toBe(false);
  });

  it("lowers every raised hand", async () => {
    let state = seatedGame();
    for (const seat of ["s1", "s3"]) {
      state = must(state, as("st"), { type: "raiseHand", seat, raised: true });
    }
    const { wrapper, client } = mountMenu({ state });
    await click(wrapper, "during-game", "lower-all-hands");
    const { seatsById } = pub(client);
    expect(Object.values(seatsById).some((s) => s.handRaised)).toBe(false);
  });

  it("shows Send Characters only with the Gardener, and sends them", async () => {
    const plain = mountMenu();
    await openTab(plain.wrapper, "new-game");
    expect(row(plain.wrapper, "send-characters").exists()).toBe(false);
    plain.wrapper.unmount();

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
    await openTab(wrapper, "new-game");
    vi.useFakeTimers();
    try {
      row(wrapper, "send-characters").trigger("click");
      await vi.advanceTimersByTimeAsync(0);
      expect(client.view.value.told.p1).toEqual({ roleId: "imp" });
      expect(ui.isRolesDistributed).toBe(true);
      await vi.advanceTimersByTimeAsync(2000);
      expect(ui.isRolesDistributed).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  it("ends the game for the side picked, after a confirmation, then offers a new game", async () => {
    const { wrapper, client } = mountMenu();
    const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(false);
    await click(wrapper, "new-game", "end-game-good");
    expect(pub(client).result).toBeNull();
    confirm.mockResolvedValue(true);
    await click(wrapper, "new-game", "end-game-evil");
    expect(confirm).toHaveBeenLastCalledWith(expect.stringContaining("Evil"));
    expect(pub(client).result).toEqual({ winner: "evil" });
    expect(row(wrapper, "end-game-good").exists()).toBe(false);
    await click(wrapper, "new-game", "new-game");
    expect(pub(client).result).toBeNull();
    expect(row(wrapper, "end-game-good").exists()).toBe(true);
    expect(row(wrapper, "new-game").exists()).toBe(false);
  });

  it("opens the co-storytellers", async () => {
    const { wrapper, ui } = mountMenu();
    await click(wrapper, "new-game", "storytellers");
    expect(ui.modals.storytellers).toBe(true);
  });

  it("copies the player link, for anyone in a live game", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    try {
      live.shareUrl = vi.fn(() => "https://town.test/#mygame");
      const { wrapper } = mountMenu({ me: "p1" });
      await click(wrapper, "new-game", "copy-link");
      expect(writeText).toHaveBeenCalledWith("https://town.test/#mygame");
      expect(dialogs.toasts.map((t) => t.message)).toContain(
        "Player link copied",
      );
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("hides the storyteller's actions from a player, and Cameras without voice", async () => {
    const player = mountMenu({ me: "p1" });
    for (const [tab, ids] of [
      [
        "new-game",
        ["end-game-good", "end-game-evil", "new-game", "storytellers"],
      ],
      ["during-game", ["secret-vote", "two-votes", "lower-all-hands"]],
    ]) {
      await openTab(player.wrapper, tab);
      for (const id of ids)
        expect(row(player.wrapper, id).exists(), id).toBe(false);
    }
    const st = mountMenu();
    await openTab(st.wrapper, "during-game");
    expect(row(st.wrapper, "cameras-allowed").exists()).toBe(false);
  });

  it("opens the reference sheet and the game state; links Discord and the source", async () => {
    const { wrapper, ui } = mountMenu({ me: "p1" });
    await click(wrapper, "app", "reference");
    expect(ui.modals.reference).toBe(true);
    await click(wrapper, "app", "game-state");
    expect(ui.modals.gameState).toBe(true);
    for (const id of ["discord", "source"]) {
      const link = row(wrapper, id);
      expect(link.element.tagName, id).toBe("A");
      expect(link.attributes("target")).toBe("_blank");
      expect(link.attributes("rel")).toBe("noopener");
    }
    expect(row(wrapper, "discord").attributes("href")).toBe(COMMUNITY_URL);
    expect(row(wrapper, "source").attributes("href")).toBe(SOURCE_URL);
  });

  it("gives the moved actions no default key, but a bound one runs (#309)", async () => {
    fakeAccountApi({ signedIn: ALICE });
    const { wrapper, client } = mountWithGame(App, {
      state: seatedGame(),
      mount: {
        global: { stubs: { Vote: { template: "<div class='vote'/>" } } },
      },
    });
    signIn();
    const keymap = useKeymapStore();
    for (const id of ["secret-vote", "end-game-good", "storytellers"]) {
      expect(keymap.keyFor(id), id).toBeNull();
    }
    try {
      keymap.rebind("secret-vote", "k");
      await wrapper.find("#app").trigger("keyup", { key: "k" });
      await flush();
      expect(pub(client).settings.secretVote).toBe(true);
    } finally {
      keymap.resetAll();
    }
  });

  it("shows the result in the town info, and clears it for a new game", async () => {
    vi.spyOn(dialog, "confirm").mockResolvedValue(true);
    fakeAccountApi({ signedIn: ALICE });
    const { wrapper } = mountWithGame(App, {
      state: seatedGame(),
      mount: {
        global: { stubs: { Vote: { template: "<div class='vote'/>" } } },
      },
    });
    await vi.waitFor(() => {
      expect(wrapper.findComponent(Menu).exists()).toBe(true);
      expect(wrapper.findComponent(TownInfo).exists()).toBe(true);
    });
    const menu = wrapper.findComponent(Menu);
    expect(wrapper.find('[data-test="game-result"]').exists()).toBe(false);
    await click(menu, "new-game", "end-game-evil");
    expect(wrapper.find('[data-test="game-result"]').text()).toContain(
      "Evil wins",
    );
    await click(menu, "new-game", "new-game");
    expect(wrapper.find('[data-test="game-result"]').exists()).toBe(false);
  });
});

describe("Menu: the controls beside the cog", () => {
  it("shows the ping in the session indicator", async () => {
    live.state = ref({ ...hosting(), ping: 42 });
    const { wrapper } = mountMenu();
    expect(wrapper.find(".session").attributes("title")).toContain(
      "(42ms latency)",
    );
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

  it("opens the vote history from the summary", async () => {
    let state = must(seatedGame(), as("st"), {
      type: "nominate",
      nominator: "s1",
      nominee: "s2",
    });
    state = must(state, as("st"), { type: "endNomination", record: true });
    const { wrapper, ui } = mountMenu({ state });
    const summary = wrapper.find(".nomlog-summary");
    expect(summary.text()).toBe("1");
    await summary.trigger("click");
    expect(ui.modals.voteHistory).toBe(true);
  });

  it("hides the vote history summary from a player", () => {
    const { wrapper } = mountMenu({ me: "p1" });
    // v-show's inline style: the wrapper isn't attached to the document, and
    // jsdom (like a browser) gives a detached element no computed style
    expect(wrapper.find(".nomlog-summary").attributes("style")).toContain(
      "display: none",
    );
  });
});

describe("App: shortcuts in a live game (#166)", () => {
  it("[J] and [H] don't offer to leave the game, or host one", async () => {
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
      await flush();
    }
    expect(dialogs.queue).toEqual([]);
    expect(live.leave).not.toHaveBeenCalled();
    expect(live.host).not.toHaveBeenCalled();
  });

  it("[Space] raises and lowers a storyteller's own hand (#277)", async () => {
    fakeAccountApi({ signedIn: ALICE });
    const { wrapper, client } = mountWithGame(App, {
      state: seatedGame(),
      mount: {
        global: { stubs: { Vote: { template: "<div class='vote'/>" } } },
      },
    });
    signIn();
    const app = wrapper.find("#app");
    await app.trigger("keyup.space");
    await flush();
    expect(pub(client).storytellerHands).toEqual(["st"]);
    await app.trigger("keyup.space");
    await flush();
    expect(pub(client).storytellerHands).toEqual([]);
  });

  it("[T] toggles the town square view (#243); Escape returns too", async () => {
    fakeAccountApi({ signedIn: ALICE });
    const { wrapper, ui } = mountWithGame(App, {
      state: seatedGame(),
      me: "p1",
      mount: {
        global: { stubs: { Vote: { template: "<div class='vote'/>" } } },
      },
    });
    signIn();
    const app = wrapper.find("#app");
    await app.trigger("keyup", { key: "t" });
    expect(ui.isPublic).toBe(true);
    await app.trigger("keyup", { key: "T" });
    expect(ui.isPublic).toBe(false);
    await app.trigger("keyup", { key: "t" });
    await app.trigger("keyup", { key: "Escape" });
    expect(ui.isPublic).toBe(false);
    // Escape with a modal open only closes the modal
    await app.trigger("keyup", { key: "t" });
    ui.toggleModal("settings");
    await app.trigger("keyup", { key: "Escape" });
    expect(ui.modals.settings).toBe(false);
    expect(ui.isPublic).toBe(true);
  });
});
