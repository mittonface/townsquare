// Show Town Square (#243): the counts card over the town square view.
import { afterEach, describe, expect, it } from "vitest";
import { nextTick } from "vue";
import TownSquareCard from "@/components/TownSquareCard.vue";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

/** seatedGame() with 8 seats, Dan (s4) dead. */
const eight = () => {
  let s = must(seatedGame(), as("st"), { type: "addSeats", count: 4 });
  s = must(s, as("st"), { type: "setDead", seat: "s4", isDead: true });
  return s;
};

let mounted;
const mountCard = (options = {}) => {
  mounted = mountWithGame(TownSquareCard, {
    state: eight(),
    ui: { isPublic: true },
    mount: { attachTo: document.body },
    ...options,
  });
  return mounted;
};

afterEach(() => mounted?.wrapper.unmount());

const text = (wrapper, name) =>
  wrapper.find(`[data-test="town-square-${name}"]`).text();

describe("TownSquareCard (#243)", () => {
  it("shows nothing outside the town square view", () => {
    const { wrapper } = mountCard({ ui: { isPublic: false } });
    expect(wrapper.find('[data-test="town-square-card"]').exists()).toBe(false);
  });

  it("shows the players, the living and the setup for the player count", () => {
    const { wrapper } = mountCard({ me: "p1" });
    expect(text(wrapper, "players")).toBe("8");
    expect(text(wrapper, "alive")).toBe("7");
    expect(text(wrapper, "townsfolk")).toBe("5");
    expect(text(wrapper, "outsider")).toBe("1");
    expect(text(wrapper, "minion")).toBe("1");
    expect(text(wrapper, "demon")).toBe("1");
    const labels = wrapper.findAll("th").map((th) => th.text());
    expect(labels).toEqual([
      "Players",
      "Alive",
      "Townsfolk",
      "Minion",
      "Outsider",
      "Demon",
    ]);
  });

  it("leaves the character types out below five players", () => {
    const { wrapper } = mountCard({ state: seatedGame() });
    expect(text(wrapper, "players")).toBe("4");
    expect(wrapper.find('[data-test="town-square-townsfolk"]').exists()).toBe(
      false,
    );
  });

  it("returns to the grimoire from its button, which has focus", async () => {
    const { wrapper, ui } = mountCard();
    await nextTick();
    const back = wrapper.find('[data-test="town-square-return"]');
    expect(back.element.tagName).toBe("BUTTON");
    expect(back.text()).toBe("Return to Grimoire (Shortcut: T)");
    expect(back.find("kbd").text()).toBe("T");
    expect(document.activeElement).toBe(back.element);
    await back.trigger("click");
    expect(ui.isPublic).toBe(false);
  });

  it("returns on Escape, and gives focus back", async () => {
    const before = document.createElement("button");
    document.body.appendChild(before);
    before.focus();
    const { wrapper, ui } = mountCard({ ui: { isPublic: false } });
    ui.toggleTownSquare();
    await nextTick();
    await nextTick();
    const back = wrapper.find('[data-test="town-square-return"]');
    expect(document.activeElement).toBe(back.element);
    await back.trigger("keyup", { key: "Escape" });
    expect(ui.isPublic).toBe(false);
    await nextTick();
    expect(document.activeElement).toBe(before);
    before.remove();
  });
});
