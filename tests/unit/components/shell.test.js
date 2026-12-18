import { describe, it, expect, vi } from "vitest";
import App from "@/App.vue";
import Intro from "@/components/Intro.vue";
import TownInfo from "@/components/TownInfo.vue";
import Token from "@/components/Token.vue";
import { state as dialogs } from "@/utils/dialog";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

// the app opens on the landing page unless a live game is open; these tests
// drive the game itself
vi.mock("@/game/landing.ts", async (importOriginal) => ({
  ...(await importOriginal()),
  showsLanding: () => false,
}));

// The converted shell (App, Intro, TownInfo, Token) reads the engine view and
// the Pinia UI store.

const mountApp = (options = {}) =>
  mountWithGame(App, {
    mount: { global: { stubs: { Vote: { template: "<div class='vote'/>" } } } },
    ...options,
  });

const key = (wrapper, k) => wrapper.find("#app").trigger("keyup", { key: k });
const flush = () => new Promise((r) => setTimeout(r));

describe("App", () => {
  it("shows the intro with no seats and the town info once there are some", async () => {
    const empty = mountApp();
    await flush();
    expect(empty.wrapper.findComponent(Intro).exists()).toBe(true);
    expect(empty.wrapper.findComponent(TownInfo).exists()).toBe(false);

    const { wrapper } = mountApp({ state: seatedGame() });
    await flush();
    expect(wrapper.findComponent(Intro).exists()).toBe(false);
    expect(wrapper.findComponent(TownInfo).exists()).toBe(true);
  });

  it("shows the vote during a nomination", async () => {
    const state = must(seatedGame(), as("st"), {
      type: "nominate",
      nominator: "s1",
      nominee: "s2",
    });
    const { wrapper } = mountApp({ state });
    await flush();
    expect(wrapper.find(".vote").exists()).toBe(true);
  });

  it("follows the phase, the static setting and the background", async () => {
    const { wrapper, ui } = mountApp({ ui: { isStatic: true } });
    const app = wrapper.find("#app");
    expect(app.classes()).toContain("static");
    expect(app.classes()).not.toContain("night");

    await key(wrapper, "n");
    await flush();
    expect(app.classes()).toContain("night");

    ui.setBackground("https://example.com/bg.png");
    await wrapper.vm.$nextTick();
    expect(app.attributes("style")).toContain("https://example.com/bg.png");
    ui.setBackground("https://example.com/bg.webm");
    await wrapper.vm.$nextTick();
    expect(wrapper.find("video#background").exists()).toBe(true);
  });

  it("runs the menu's shortcuts (#240)", async () => {
    const { wrapper, ui, layout } = mountApp({ state: seatedGame() });
    await key(wrapper, "1");
    expect(ui.modals.gather).toBe(true);
    await key(wrapper, "Escape");
    await key(wrapper, "2");
    expect(ui.modals.edition).toBe(true);
    await key(wrapper, "Escape");
    await key(wrapper, "4");
    expect(ui.modals.edition).toBe(false);
    expect(ui.modals.npc).toBe(true);
    await key(wrapper, "Escape");
    expect(ui.modals.npc).toBe(false);
    await key(wrapper, "Q");
    expect(ui.modals.settings).toBe(true);
    await key(wrapper, "Escape");
    expect(ui.modals.settings).toBe(false);
    // the right-edge panels: the characters, and the first night's order
    await key(wrapper, "c");
    expect(layout.state.right).toBe("characters");
    await key(wrapper, "o");
    expect(layout.state.right).toBe("firstNight");
    expect(layout.state.expanded.firstNight).toBe(false);
    await key(wrapper, "o");
    expect(layout.state.right).toBe("firstNight");
    expect(layout.state.expanded.firstNight).toBe(true);
    await key(wrapper, "o");
    expect(layout.state.right).toBeNull();
    // four seats: too few to choose characters for, so [5] is greyed
    await key(wrapper, "5");
    expect(ui.modals.roles).toBe(false);
  });

  it("gives the old keys up to #240's (A, E, G, R, S)", async () => {
    const { wrapper, ui, client } = mountApp({ state: seatedGame() });
    for (const k of ["a", "e", "g", "r", "s"]) await key(wrapper, k);
    await flush();
    expect(Object.values(ui.modals).some(Boolean)).toBe(false);
    expect(ui.isPublic).toBe(false);
    expect(client.view.value.public.seats).toHaveLength(4);
    expect(client.view.value.public.phase.time).toBe("day");
    expect(dialogs.queue).toHaveLength(0);
  });

  it("asks before leaving the game on [L]", async () => {
    const { wrapper } = mountApp({ state: seatedGame(), me: "p1" });
    await key(wrapper, "l");
    expect(dialogs.queue).toHaveLength(1);
    expect(dialogs.queue[0].message).toContain("leave the game");
  });

  it("ignores shortcuts with any modifier held", async () => {
    const { wrapper, ui } = mountApp();
    for (const modifier of ["ctrlKey", "metaKey", "altKey", "shiftKey"]) {
      await wrapper
        .find("#app")
        .trigger("keyup", { key: "q", [modifier]: true });
    }
    expect(ui.modals.settings).toBe(false);
  });

  it("runs no shortcut while a modal is open; Escape still closes it (#309)", async () => {
    const { wrapper, ui, layout } = mountApp({ state: seatedGame() });
    await key(wrapper, "q");
    expect(ui.modals.settings).toBe(true);
    // neither another modal's key nor its own, nor a panel's
    for (const k of ["2", "q", "c", "t"]) await key(wrapper, k);
    expect(ui.modals.settings).toBe(true);
    expect(ui.modals.edition).toBe(false);
    expect(layout.state.right).toBeNull();
    expect(ui.isPublic).toBe(false);
    await key(wrapper, "Escape");
    expect(ui.modals.settings).toBe(false);
  });

  it("runs a rebound key's action, and the old key no longer (#309)", async () => {
    localStorage.setItem(
      "townsquare:keymap:v1",
      JSON.stringify({ settings: "k" }),
    );
    try {
      const { wrapper, ui } = mountApp({ state: seatedGame() });
      await key(wrapper, "q");
      expect(ui.modals.settings).toBe(false);
      await key(wrapper, "k");
      expect(ui.modals.settings).toBe(true);
    } finally {
      localStorage.removeItem("townsquare:keymap:v1");
    }
  });

  it("keeps storyteller shortcuts from players", async () => {
    const { wrapper, ui, client } = mountApp({ state: seatedGame(), me: "p1" });
    for (const k of ["1", "2", "4", "5", "n", "v", "r", "z", "g"]) {
      await key(wrapper, k);
    }
    await flush();
    expect(Object.values(ui.modals).some(Boolean)).toBe(false);
    expect(client.view.value.public.phase.time).toBe("day");
    expect(dialogs.queue).toHaveLength(0);
  });

  it("clears the block at nightfall", async () => {
    const state = must(seatedGame(), as("st"), {
      type: "markSeat",
      seat: "s1",
    });
    const { wrapper, client } = mountApp({ state });
    await key(wrapper, "n");
    await flush();
    expect(client.view.value.public.markedSeat).toBeNull();
    await key(wrapper, "n");
    await flush();
    expect(client.view.value.public.phase.time).toBe("day");
  });

  it("raises and lowers a seated player's hand with space", async () => {
    const { wrapper, client } = mountApp({ state: seatedGame(), me: "p2" });
    await wrapper.find("#app").trigger("keyup.space");
    await flush();
    expect(client.view.value.public.seatsById.s2.handRaised).toBe(true);
    await wrapper.find("#app").trigger("keyup.space");
    await flush();
    expect(client.view.value.public.seatsById.s2.handRaised).toBe(false);
  });

  it("does nothing on space without a seat", async () => {
    const { wrapper, client } = mountApp({ state: seatedGame() });
    const before = client.view.value;
    await wrapper.find("#app").trigger("keyup.space");
    await flush();
    expect(client.view.value).toBe(before);
  });
});

describe("Intro", () => {
  it("opens the menu", async () => {
    const { wrapper, ui } = mountWithGame(Intro);
    await wrapper.find(".button").trigger("click");
    expect(ui.isMenuOpen).toBe(true);
  });
});

describe("TownInfo", () => {
  it("counts seats, the living and votes from the view", () => {
    let state = must(seatedGame(), as("st"), {
      type: "setDead",
      seat: "s1",
      isDead: true,
    });
    state = must(state, as("st"), { type: "addSeats", count: 1 });
    const { wrapper } = mountWithGame(TownInfo, { state });
    const text = wrapper.text();
    expect(text).toContain("5");
    expect(text).toContain("4"); // alive
    expect(text).not.toContain("Please add more players!");
    expect(text).not.toContain("Night phase");
  });

  it("asks for more players below five", () => {
    const { wrapper } = mountWithGame(TownInfo, { state: seatedGame() });
    expect(wrapper.text()).toContain("Please add more players!");
  });

  it("shows a custom script's name and author", () => {
    const state = must(seatedGame(), as("st"), {
      type: "loadScript",
      roles: ["imp"],
      meta: { name: "My Script", author: "Me" },
    });
    const { wrapper } = mountWithGame(TownInfo, { state });
    expect(wrapper.find(".meta").text()).toBe("My Script by Me");
  });
});

describe("Token", () => {
  const role = {
    id: "mine",
    name: "Mine",
    team: "townsfolk",
    edition: "custom",
    ability: "Do things.",
    image: "https://example.com/mine.png",
    imageAlt: "townsfolk",
    firstNight: 1,
    otherNight: 0,
    reminders: ["a"],
    setup: true,
  };

  it("uses custom art only with the UI store's image opt-in", async () => {
    const { wrapper, ui } = mountWithGame(Token, { props: { role } });
    const icon = () => wrapper.find(".icon").attributes("style") ?? "";
    expect(icon()).not.toContain("example.com");
    ui.toggleImageOptIn(true);
    await wrapper.vm.$nextTick();
    expect(icon()).toContain("https://example.com/mine.png");
  });

  it("renders the role's leaves, name and ability, and emits set-role", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const { wrapper } = mountWithGame(Token, { props: { role } });
    expect(wrapper.find(".leaf-left").exists()).toBe(true);
    expect(wrapper.find(".leaf-right").exists()).toBe(false);
    expect(wrapper.find(".leaf-top1").exists()).toBe(true);
    expect(wrapper.find(".leaf-orange").exists()).toBe(true);
    expect(wrapper.find(".ability").text()).toBe("Do things.");
    await wrapper.trigger("click");
    expect(wrapper.emitted("set-role")).toHaveLength(1);
  });
});
