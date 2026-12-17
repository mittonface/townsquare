import { describe, it, expect, vi } from "vitest";
import App from "@/App.vue";
import Intro from "@/components/Intro.vue";
import TownInfo from "@/components/TownInfo.vue";
import Token from "@/components/Token.vue";
import { state as dialogs, settle } from "@/utils/dialog";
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
    expect(empty.wrapper.findComponent(Intro).exists()).toBe(true);
    expect(empty.wrapper.findComponent(TownInfo).exists()).toBe(false);

    const { wrapper } = mountApp({ state: seatedGame() });
    expect(wrapper.findComponent(Intro).exists()).toBe(false);
    expect(wrapper.findComponent(TownInfo).exists()).toBe(true);
  });

  it("shows the vote during a nomination", () => {
    const state = must(seatedGame(), as("st"), {
      type: "nominate",
      nominator: "s1",
      nominee: "s2",
    });
    const { wrapper } = mountApp({ state });
    expect(wrapper.find(".vote").exists()).toBe(true);
  });

  it("follows the phase, the static setting and the background", async () => {
    const { wrapper, ui } = mountApp({ ui: { isStatic: true } });
    const app = wrapper.find("#app");
    expect(app.classes()).toContain("static");
    expect(app.classes()).not.toContain("night");

    await key(wrapper, "s");
    await flush();
    expect(app.classes()).toContain("night");

    ui.setBackground("https://example.com/bg.png");
    await wrapper.vm.$nextTick();
    expect(app.attributes("style")).toContain("https://example.com/bg.png");
    ui.setBackground("https://example.com/bg.webm");
    await wrapper.vm.$nextTick();
    expect(wrapper.find("video#background").exists()).toBe(true);
  });

  it("toggles modals, the grimoire and the menu-free shortcuts", async () => {
    const { wrapper, ui } = mountApp();
    await key(wrapper, "r");
    expect(ui.modals.reference).toBe(true);
    await key(wrapper, "n");
    expect(ui.modals.reference).toBe(false);
    expect(ui.modals.nightOrder).toBe(true);
    await key(wrapper, "Escape");
    expect(ui.modals.nightOrder).toBe(false);
    await key(wrapper, "e");
    expect(ui.modals.edition).toBe(true);
    await key(wrapper, "g");
    expect(ui.isPublic).toBe(true);
  });

  it("ignores shortcuts with ctrl or meta held", async () => {
    const { wrapper, ui } = mountApp();
    await wrapper.find("#app").trigger("keyup", { key: "r", ctrlKey: true });
    expect(ui.modals.reference).toBe(false);
  });

  it("keeps storyteller shortcuts from players", async () => {
    const { wrapper, ui, client } = mountApp({ state: seatedGame(), me: "p1" });
    for (const k of ["e", "c", "v", "s", "a"]) await key(wrapper, k);
    await flush();
    expect(Object.values(ui.modals).some(Boolean)).toBe(false);
    expect(client.view.value.public.phase.time).toBe("day");
    expect(dialogs.queue).toHaveLength(0);
  });

  it("adds a labelled seat with [A]", async () => {
    const { wrapper, client } = mountApp();
    await key(wrapper, "a");
    expect(dialogs.queue[0]).toMatchObject({
      type: "prompt",
      defaultValue: "Player 1",
    });
    settle("Alice");
    await flush();
    const { seats, seatsById } = client.view.value.public;
    expect(seats).toHaveLength(1);
    expect(seatsById[seats[0]].label).toBe("Alice");
  });

  it("adds nothing when the prompt is cancelled", async () => {
    const { wrapper, client } = mountApp();
    await key(wrapper, "a");
    settle(null);
    await flush();
    expect(client.view.value.public.seats).toHaveLength(0);
  });

  it("clears the block at nightfall", async () => {
    const state = must(seatedGame(), as("st"), {
      type: "markSeat",
      seat: "s1",
    });
    const { wrapper, client } = mountApp({ state });
    await key(wrapper, "s");
    await flush();
    expect(client.view.value.public.markedSeat).toBeNull();
    await key(wrapper, "s");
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
