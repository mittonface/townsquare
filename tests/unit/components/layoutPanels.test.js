import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import FloatingWindow from "@/components/layout/FloatingWindow.vue";
import LeftDock from "@/components/layout/LeftDock.vue";
import RightDock from "@/components/layout/RightDock.vue";
import StatusBlock from "@/components/layout/StatusBlock.vue";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

// The grimoire layout (#148): edge tabs, docked and floating panels, the
// right-hand character and night order panels, and the status block.

const flush = () => new Promise((r) => setTimeout(r));
// Vue ignores an event that bubbles to a listener attached in the same
// millisecond the event was first handled (runtime-dom's invoker guard), and
// the window's root listens for pointerdown in the capture phase: a pointer
// dispatched straight after mounting can be dropped. Let the clock move first.
const settle = () => new Promise((r) => setTimeout(r, 2));
const viewport = { w: 1440, h: 900 };

const pointer = (type, x, y) => {
  const event = new MouseEvent(type, {
    clientX: x,
    clientY: y,
    button: 0,
    bubbles: true,
  });
  return event;
};

describe("FloatingWindow", () => {
  // jsdom's simulated mouse has no pressed buttons, so setPointerCapture()
  // throws NotFoundError for these synthetic pointers ("no active pointer"),
  // where a browser's real pointerdown would capture.
  let capture;
  beforeEach(() => {
    capture = vi
      .spyOn(Element.prototype, "setPointerCapture")
      .mockImplementation(() => {});
  });
  afterEach(() => capture.mockRestore());

  const mountWindow = (rect = { x: 100, y: 100, w: 300, h: 300 }) =>
    mount(FloatingWindow, {
      props: { panel: "text", title: "Text chat", rect, viewport },
      global: { stubs: { "font-awesome-icon": true } },
      attachTo: document.body,
    });

  it("is a dialog labelled by its title bar", () => {
    const wrapper = mountWindow();
    const id = wrapper.attributes("aria-labelledby");
    expect(wrapper.attributes("role")).toBe("dialog");
    expect(wrapper.find(`#${id}`).text()).toBe("Text chat");
    wrapper.unmount();
  });

  it("drags by the title bar, kept on screen, and saves where it ends up", async () => {
    const wrapper = mountWindow();
    await settle();
    const bar = wrapper.find('[data-test="floating-titlebar"]').element;
    bar.dispatchEvent(pointer("pointerdown", 150, 110));
    expect(capture).toHaveBeenCalledOnce();
    bar.dispatchEvent(pointer("pointermove", 250, 160));
    await flush();
    expect(wrapper.attributes("style")).toContain("left: 200px");
    bar.dispatchEvent(pointer("pointermove", 5000, 5000));
    bar.dispatchEvent(pointer("pointerup", 5000, 5000));
    expect(wrapper.emitted("move")).toEqual([
      [{ x: 1140, y: 600, w: 300, h: 300 }],
    ]);
    wrapper.unmount();
  });

  it("resizes by the corner grip", async () => {
    const wrapper = mountWindow();
    await settle();
    const grip = wrapper.find('[data-test="floating-resize"]').element;
    grip.dispatchEvent(pointer("pointerdown", 400, 400));
    grip.dispatchEvent(pointer("pointermove", 450, 380));
    grip.dispatchEvent(pointer("pointerup", 450, 380));
    expect(wrapper.emitted("move")).toEqual([
      [{ x: 100, y: 100, w: 350, h: 280 }],
    ]);
    wrapper.unmount();
  });

  it("moves with the arrow keys and resizes with Shift, without reaching the app's shortcuts", async () => {
    const wrapper = mountWindow();
    const bar = wrapper.find('[data-test="floating-titlebar"]');
    let reachedApp = false;
    document.body.addEventListener("keyup", () => (reachedApp = true), {
      once: true,
    });
    await bar.trigger("keydown", { key: "ArrowRight" });
    await bar.trigger("keydown", { key: "ArrowDown", shiftKey: true });
    await bar.trigger("keyup", { key: "ArrowDown" });
    expect(wrapper.emitted("move")).toEqual([
      [{ x: 110, y: 100, w: 300, h: 300 }],
      [{ x: 100, y: 100, w: 300, h: 310 }],
    ]);
    expect(reachedApp).toBe(false);
    wrapper.unmount();
  });

  it("docks and closes from its buttons", async () => {
    const wrapper = mountWindow();
    await wrapper.find('[data-test="floating-dock"]').trigger("click");
    await wrapper.find('[data-test="floating-close"]').trigger("click");
    expect(wrapper.emitted("dock")).toHaveLength(1);
    expect(wrapper.emitted("close")).toHaveLength(1);
    wrapper.unmount();
  });
});

describe("LeftDock", () => {
  const originalMatchMedia = window.matchMedia;
  afterEach(() => {
    window.matchMedia = originalMatchMedia;
  });

  it("offers VOICE, TEXT, NPCS and BLUFFS to a storyteller, as buttons with aria-expanded", () => {
    const { wrapper } = mountWithGame(LeftDock, {
      state: seatedGame(),
      me: "st",
    });
    const tabs = wrapper.findAll(".edge-tab");
    expect(tabs.map((t) => t.attributes("data-panel"))).toEqual([
      "voice",
      "text",
      "npcs",
      "bluffs",
    ]);
    expect(tabs.every((t) => t.element.tagName === "BUTTON")).toBe(true);
    expect(tabs.map((t) => t.attributes("aria-expanded"))).toEqual([
      "false",
      "true",
      "false",
      "false",
    ]);
  });

  it("gives a player NPCS only when some are in play, and hides BLUFFS on the public town square", async () => {
    const { wrapper, ui } = mountWithGame(LeftDock, {
      state: seatedGame(),
      me: "p1",
    });
    const panels = () =>
      wrapper.findAll(".edge-tab").map((t) => t.attributes("data-panel"));
    expect(panels()).toEqual(["voice", "text", "bluffs"]);
    ui.toggleGrimoire(true);
    await flush();
    expect(panels()).toEqual(["voice", "text"]);
    const npcs = mountWithGame(LeftDock, {
      state: must(seatedGame(), as("st"), { type: "addNpc", roleId: "angel" }),
      me: "p1",
    });
    expect(
      npcs.wrapper.findAll(".edge-tab").map((t) => t.attributes("data-panel")),
    ).toContain("npcs");
  });

  it("pops the docked panel out into a window and docks it back", async () => {
    const { wrapper, layout } = mountWithGame(LeftDock, {
      state: seatedGame(),
      me: "st",
      layout: { left: "bluffs" },
    });
    await wrapper.find('[data-test="panel-popout"]').trigger("click");
    await flush();
    expect(wrapper.find('[data-test="left-panel"]').exists()).toBe(false);
    const window = wrapper.find(
      '[data-test="floating-window"][data-panel="bluffs"]',
    );
    expect(window.find('[data-test="bluffs-panel"]').exists()).toBe(true);
    // its tab still says it's open
    expect(
      wrapper.find('[data-test="bluffs-toggle"]').attributes("aria-expanded"),
    ).toBe("true");
    await window.find('[data-test="floating-dock"]').trigger("click");
    await flush();
    expect(layout.state.floating).toEqual([]);
    expect(
      wrapper
        .find('[data-test="left-panel"][data-panel="bluffs"]')
        .find('[data-test="bluffs-panel"]')
        .exists(),
    ).toBe(true);
  });

  it("on a narrow screen the panel is a sheet: no pop-out, and floating panels show docked", async () => {
    window.matchMedia = (query) => ({ matches: query.includes("max-width") });
    const { wrapper } = mountWithGame(LeftDock, {
      state: seatedGame(),
      me: "st",
      layout: {
        left: "text",
        floating: ["text"],
        rects: { text: { x: 10, y: 10, w: 300, h: 300 } },
      },
    });
    await flush();
    expect(wrapper.find(".left-dock").classes()).toContain("narrow");
    expect(wrapper.find('[data-test="floating-window"]').exists()).toBe(false);
    expect(wrapper.find('[data-test="left-panel"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="panel-popout"]').exists()).toBe(false);
  });

  it("puts the storytellers' cameras at the top of the left column", () => {
    const { wrapper } = mountWithGame(LeftDock, {
      state: seatedGame(),
      me: "p1",
    });
    const column = wrapper.find(".left-column");
    expect(column.element.firstElementChild).toBeTruthy();
  });
});

describe("RightDock", () => {
  const panels = (wrapper) =>
    wrapper
      .findAll('[data-test="right-tab"]')
      .map((t) => t.attributes("data-panel"));

  it("gives storytellers the characters and both night orders", () => {
    const { wrapper } = mountWithGame(RightDock, {
      state: seatedGame(),
      me: "st",
    });
    expect(panels(wrapper)).toEqual([
      "characters",
      "firstNight",
      "otherNights",
    ]);
  });

  for (const me of ["p1", "spec"]) {
    it(`gives ${me === "p1" ? "players" : "spectators"} the night orders only with the setting`, async () => {
      const { wrapper, layout } = mountWithGame(RightDock, {
        state: seatedGame(),
        me,
        layout: { right: "firstNight" },
      });
      expect(panels(wrapper)).toEqual(["characters"]);
      // a night panel left open from before doesn't show
      expect(wrapper.find('[data-test="right-panel"]').exists()).toBe(false);
      layout.toggleNightOrders(true);
      await flush();
      expect(panels(wrapper)).toEqual([
        "characters",
        "firstNight",
        "otherNights",
      ]);
      expect(
        wrapper.find('[data-test="right-panel"]').attributes("data-panel"),
      ).toBe("firstNight");
    });
  }

  it("lists the characters by team, compact or expanded", async () => {
    const { wrapper } = mountWithGame(RightDock, {
      state: seatedGame(),
      me: "p1",
    });
    const tab = wrapper.find(
      '[data-test="right-tab"][data-panel="characters"]',
    );
    await tab.trigger("click");
    expect(tab.attributes("aria-expanded")).toBe("true");
    const panel = wrapper.find('[data-test="characters-panel"]');
    expect(
      panel.findAll("section").map((s) => s.attributes("data-team")),
    ).toEqual(["townsfolk", "outsider", "minion", "demon", "traveller"]);
    expect(panel.findAll('[data-test="character-row"]').length).toBeGreaterThan(
      10,
    );
    expect(panel.find('[data-test="character-ability"]').exists()).toBe(false);
    await wrapper.find('[data-test="panel-mode"]').trigger("click");
    expect(
      wrapper.find('[data-test="character-ability"]').text().length,
    ).toBeGreaterThan(10);
  });

  it("cycles a tab closed, compact, detailed, closed, and says what the next click does (#280)", async () => {
    const { wrapper, layout } = mountWithGame(RightDock, {
      state: seatedGame(),
      me: "p1",
      layout: { expanded: { characters: true } },
    });
    const tab = () =>
      wrapper.find('[data-test="right-tab"][data-panel="characters"]');
    expect(tab().attributes("aria-label")).toBe("Characters");
    await tab().trigger("click");
    // opens compact even though detailed was remembered
    expect(wrapper.find('[data-test="character-ability"]').exists()).toBe(
      false,
    );
    expect(tab().attributes("aria-label")).toBe(
      "Show the full text of Characters",
    );
    await tab().trigger("click");
    expect(wrapper.find('[data-test="character-ability"]').exists()).toBe(true);
    expect(tab().attributes("aria-label")).toBe("Hide Characters");
    expect(tab().attributes("title")).toBe("Hide Characters");
    await tab().trigger("click");
    expect(wrapper.find('[data-test="right-panel"]').exists()).toBe(false);
    expect(layout.state.right).toBeNull();
  });

  it("opens another tab compact, and the header buttons still work (#280)", async () => {
    const { wrapper, layout } = mountWithGame(RightDock, {
      state: seatedGame(),
      me: "st",
    });
    const tab = (p) =>
      wrapper.find(`[data-test="right-tab"][data-panel="${p}"]`);
    await tab("characters").trigger("click");
    await tab("characters").trigger("click");
    await tab("firstNight").trigger("click");
    expect(layout.state.right).toBe("firstNight");
    expect(wrapper.find('[data-test="night-reminder"]').exists()).toBe(false);
    await wrapper.find('[data-test="panel-mode"]').trigger("click");
    expect(wrapper.find('[data-test="night-reminder"]').exists()).toBe(true);
    await wrapper.find('[data-test="right-panel-close"]').trigger("click");
    expect(layout.state.right).toBeNull();
  });

  it("shows the night order with reminders when expanded", async () => {
    const { wrapper, layout } = mountWithGame(RightDock, {
      state: seatedGame(),
      me: "st",
      layout: { right: "firstNight" },
    });
    const rows = wrapper.findAll('[data-test="night-row"]');
    expect(rows[0].attributes("data-role")).toBe("dusk");
    expect(wrapper.find('[data-test="night-reminder"]').exists()).toBe(false);
    layout.toggleExpanded("firstNight");
    await flush();
    expect(wrapper.find('[data-test="night-reminder"]').text()).toContain(
      "Start the Night Phase",
    );
  });

  it("opens the Wake panel from a character's row (#397)", async () => {
    let state = must(seatedGame(), as("st"), {
      type: "setEdition",
      editionId: "tb",
    });
    state = must(state, as("st"), {
      type: "assignRole",
      seat: "s1",
      roleId: "washerwoman",
    });
    const { wrapper, ui } = mountWithGame(RightDock, {
      state,
      me: "st",
      layout: { right: "firstNight" },
    });
    const wake = wrapper.findAll('[data-test="night-order-wake"]');
    // only the character in play has one
    expect(wake).toHaveLength(1);
    await wake[0].trigger("click");
    expect(ui.wakeSeats).toEqual(["s1"]);
  });
});

describe("StatusBlock", () => {
  it("shows the phase and how many players are alive", async () => {
    const { wrapper, client } = mountWithGame(StatusBlock, {
      state: seatedGame(),
      me: "st",
    });
    expect(wrapper.find('[data-test="status-phase"]').text()).toBe(
      "In between games",
    );
    expect(wrapper.find('[data-test="status-alive"]').text()).toBe(
      "4 / 4 players alive",
    );
    client.act(as("st"), { type: "setPhase", time: "night" });
    client.act(as("st"), { type: "setDead", seat: "s1", isDead: true });
    await flush();
    expect(wrapper.find('[data-test="status-phase"]').text()).toBe("Night 1");
    expect(wrapper.find('[data-test="status-alive"]').text()).toBe(
      "3 / 4 players alive",
    );
    client.act(as("st"), { type: "setPhase", time: "day" });
    await flush();
    expect(wrapper.find('[data-test="status-phase"]').text()).toBe("Day 1");
    expect(wrapper.find('[data-test="status-connection"]').exists()).toBe(true);
  });
});
