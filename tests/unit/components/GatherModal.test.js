import { describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import GatherModal from "@/components/modals/GatherModal.vue";
import { dialog, state as dialogs } from "@/utils/dialog";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

// Gather Your Players (#241): New Game > [1].

const flush = () => new Promise((r) => setTimeout(r));

const mountGather = async (options = {}) => {
  const mounted = mountWithGame(GatherModal, {
    state: seatedGame(),
    ...options,
  });
  mounted.ui.toggleModal("gather");
  await nextTick();
  return mounted;
};

const press = async (wrapper, name) => {
  await wrapper.find(`[data-test="gather-${name}"]`).trigger("click");
  await flush();
};

const pub = (client) => client.view.value.public;

describe("Gather Your Players", () => {
  it("adds empty seats, without names", async () => {
    const prompt = vi.spyOn(dialog, "prompt");
    const { wrapper, client } = await mountGather();
    expect(wrapper.find('[data-test="gather-count"]').text()).toBe(
      "4 seats, 3 claimed",
    );
    await press(wrapper, "add");
    await press(wrapper, "add");
    expect(pub(client).seats).toHaveLength(6);
    expect(pub(client).seatsById.s6.label).toBe("");
    expect(wrapper.find('[data-test="gather-count"]').text()).toBe(
      "6 seats, 3 claimed",
    );
    expect(prompt).not.toHaveBeenCalled();
    expect(dialogs.toasts).toEqual([]);
  });

  it("stops adding at twenty seats", async () => {
    const state = must(seatedGame(), as("st"), { type: "addSeats", count: 16 });
    const { wrapper, client } = await mountGather({ state });
    const add = wrapper.find('[data-test="gather-add"]');
    expect(add.attributes("disabled")).toBeDefined();
    await press(wrapper, "add");
    expect(pub(client).seats).toHaveLength(20);
  });

  it("shuffles the seats", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    const { wrapper, client } = await mountGather();
    const before = [...pub(client).seats];
    await press(wrapper, "shuffle");
    const after = pub(client).seats;
    expect([...after].sort()).toEqual([...before].sort());
    expect(after).not.toEqual(before);
    vi.restoreAllMocks();
  });

  it("clears the empty seats, keeping the claimed ones", async () => {
    const state = must(seatedGame(), as("st"), { type: "addSeats", count: 3 });
    const { wrapper, client } = await mountGather({ state });
    expect(pub(client).seats).toHaveLength(7);
    await press(wrapper, "clear-empty");
    // Dan's seat had only a label: it is unclaimed too
    expect(pub(client).seats).toEqual(["s1", "s2", "s3"]);
    expect(
      wrapper.find('[data-test="gather-clear-empty"]').attributes("disabled"),
    ).toBeDefined();
  });

  it("clears all seats only after a confirmation", async () => {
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
    const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(false);
    const { wrapper, client } = await mountGather({ state });
    await press(wrapper, "clear-all");
    expect(pub(client).seats).toHaveLength(4);
    confirm.mockResolvedValue(true);
    await press(wrapper, "clear-all");
    expect(pub(client).seats).toEqual([]);
    expect(pub(client).nomination).toBeNull();
    expect(client.view.value.grimoire.bluffs).toEqual([null, null, null]);
  });

  it("goes on to Select an Edition", async () => {
    const { wrapper, ui } = await mountGather();
    await press(wrapper, "next");
    expect(ui.modals.edition).toBe(true);
    expect(ui.modals.gather).toBe(false);
  });

  it("hides the tutorial step when Show App Tutorial Steps is unticked, and remembers", async () => {
    const { wrapper, ui } = await mountGather();
    const toggle = wrapper.find('[data-test="gather-tutorial-toggle"]');
    expect(toggle.element.checked).toBe(true);
    await toggle.setValue(false);
    expect(ui.isTutorialHidden).toBe(true);
    expect(wrapper.find('[data-test="gather-tutorial"]').exists()).toBe(false);
    expect(localStorage.getItem("tutorialHidden")).toBe("1");
    await toggle.setValue(true);
    expect(ui.isTutorialHidden).toBe(false);
    expect(localStorage.getItem("tutorialHidden")).toBeNull();
  });

  it("is the storyteller's only", async () => {
    const { wrapper } = await mountGather({ me: "p1" });
    expect(wrapper.find('[data-test="gather"]').exists()).toBe(false);
  });

  it("starts from no seats", async () => {
    const state = must(seatedGame(), as("st"), { type: "clearSeats" });
    const { wrapper } = await mountGather({ state });
    expect(wrapper.find('[data-test="gather-count"]').text()).toBe(
      "0 seats, 0 claimed",
    );
    expect(
      wrapper.find('[data-test="gather-clear-all"]').attributes("disabled"),
    ).toBeDefined();
  });
});
