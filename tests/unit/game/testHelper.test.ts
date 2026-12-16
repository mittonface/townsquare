import { describe, expect, it, vi } from "vitest";
import { defineComponent, h } from "vue";
import { mount } from "@vue/test-utils";
import { sendOrToast, useGame } from "@/game/plugin";
import { useUiStore } from "@/stores/ui";
import { state as dialogs } from "@/utils/dialog";
import {
  memoryStorage,
  mountWithGame,
  seatedGame,
  testClient,
} from "../../helpers/game.ts";

/** Shows the seat count and the UI zoom; a button adds a seat. */
const Probe = defineComponent({
  props: { label: { type: String, default: "" } },
  setup(props) {
    const game = useGame();
    const ui = useUiStore();
    return () =>
      h("div", [
        h(
          "span",
          { class: "seats" },
          String(game.view.value.public.seats.length),
        ),
        h("span", { class: "zoom" }, String(ui.zoom)),
        h("span", { class: "label" }, props.label),
        h("button", { onClick: () => sendOrToast(game, { type: "addSeat" }) }),
      ]);
  },
});

describe("mountWithGame", () => {
  it("mounts with a fresh local game by default", () => {
    const { wrapper, client } = mountWithGame(Probe);
    expect(wrapper.find(".seats").text()).toBe("0");
    expect(client.view.value.me?.kind).toBe("storyteller");
  });

  it("seeds the game, acts as the fixture storyteller, and re-renders on send", async () => {
    const { wrapper, client } = mountWithGame(Probe, { state: seatedGame() });
    expect(client.me.value).toBe("st");
    expect(wrapper.find(".seats").text()).toBe("4");
    await wrapper.find("button").trigger("click");
    await wrapper.vm.$nextTick();
    expect(wrapper.find(".seats").text()).toBe("5");
  });

  it("can act as another member", async () => {
    const { wrapper } = mountWithGame(Probe, { state: seatedGame(), me: "p1" });
    await wrapper.find("button").trigger("click");
    // players can't add seats: an error toast, no change
    const toasts = dialogs.toasts as { message: string; type: string }[];
    expect(toasts.map((t) => [t.message, t.type])).toEqual([
      ["not allowed: addSeat", "error"],
    ]);
    expect(wrapper.find(".seats").text()).toBe("4");
  });

  it("passes props and UI state, and provides a Vuex store", () => {
    const { wrapper, ui, store } = mountWithGame(Probe, {
      props: { label: "hi" },
      ui: { zoom: 2 },
    });
    expect(wrapper.find(".label").text()).toBe("hi");
    expect(wrapper.find(".zoom").text()).toBe("2");
    expect(ui.zoom).toBe(2);
    expect(store.state.players.players).toEqual([]);
  });

  it("never touches localStorage", async () => {
    const { wrapper } = mountWithGame(Probe);
    await wrapper.find("button").trigger("click");
    expect(localStorage.length).toBe(0);
  });
});

describe("testClient / memoryStorage", () => {
  it("records effects instead of performing them", async () => {
    const { client, track } = testClient({ state: seatedGame() });
    await client.send({ type: "sendCharacters" });
    expect(track).toHaveBeenCalledWith("send_roles", { player_count: 4 });
  });

  it("stores strings", () => {
    const storage = memoryStorage({ a: "1" });
    storage.setItem("b", "2");
    storage.removeItem("a");
    expect([...storage.data]).toEqual([["b", "2"]]);
    expect(storage.getItem("a")).toBeNull();
  });
});

describe("useGame", () => {
  it("throws without the plugin", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const Bare = defineComponent({
      setup() {
        useGame();
        return () => h("div");
      },
    });
    expect(() => mount(Bare)).toThrow(/game plugin/);
  });
});
