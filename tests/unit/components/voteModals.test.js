import { describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import { nextTick } from "vue";
import GameStateModal from "@/components/modals/GameStateModal.vue";
import VoteHistoryModal from "@/components/modals/VoteHistoryModal.vue";
import { state as dialogs } from "@/utils/dialog";
import { gameToJson, importGameJson } from "@/game";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

const st = (state, command) => must(state, as("st"), command);

/** A finished vote in the history: Alice nominated Bob, Alice and Cara voted. */
const withHistory = () => {
  let state = seatedGame();
  state = st(state, { type: "nominate", nominator: "s1", nominee: "s2" });
  state = st(state, { type: "vote", seat: "s1", value: 1 });
  state = st(state, { type: "vote", seat: "s3", value: 1 });
  state = st(state, { type: "startVote", countdown: false });
  for (let i = 0; i < 5; i++) {
    state = must(state, { kind: "system" }, { type: "tickVote" });
  }
  return st(state, {
    type: "endNomination",
    at: new Date(2024, 0, 1, 9, 5).getTime(),
  });
};

describe("VoteHistoryModal", () => {
  it("is closed until the modal is opened", () => {
    const { wrapper } = mountWithGame(VoteHistoryModal, {
      state: withHistory(),
      ui: {},
    });
    expect(wrapper.find(".modal").exists()).toBe(false);
  });

  it("renders the nominator, nominee, votes, majority and voters", async () => {
    const { wrapper, ui } = mountWithGame(VoteHistoryModal, {
      state: withHistory(),
    });
    ui.toggleModal("voteHistory");
    await nextTick();
    const cells = wrapper.findAll("tbody tr td").map((td) => td.text());
    expect(cells[0]).toBe("09:05");
    expect(cells[1]).toBe("Alice");
    // 2 of 4 alive: Bob ended the day on the block (#297)
    expect(cells[2]).toMatch(/^Bob\s+on the block$/);
    expect(cells[3]).toBe("execution");
    expect(cells[4]).toBe("2");
    expect(cells[5]).toBe("2");
    expect(cells[6]).toBe("Cara, Alice");
  });

  it("marks a secret vote and an exile", async () => {
    let state = st(seatedGame(), {
      type: "setSetting",
      key: "secretVote",
      value: true,
    });
    state = st(state, { type: "nominate", nominator: "s1", nominee: "s2" });
    state = st(state, { type: "endNomination", record: true });
    const { wrapper, ui } = mountWithGame(VoteHistoryModal, { state });
    ui.toggleModal("voteHistory");
    await nextTick();
    expect(wrapper.find("tbody").text()).toContain("(secret)");
  });

  it("marks who was on the block at the end of each day (#297)", async () => {
    const recorded = (state, nominee, yes) => {
      state = st(state, { type: "nominate", nominator: "s1", nominee });
      for (const seat of yes) {
        state = st(state, { type: "vote", seat, value: 1 });
      }
      return st(state, { type: "endNomination", record: true });
    };
    // day 0: Bob on the block, then Cara ties him: nobody
    let state = recorded(seatedGame(), "s2", ["s1", "s2"]);
    state = recorded(state, "s3", ["s1", "s3"]);
    // day 1: Alice short of the majority, then Bob
    state = st(state, { type: "setPhase", time: "night" });
    state = st(state, { type: "setPhase", time: "day" });
    state = recorded(state, "s1", ["s1"]);
    state = recorded(state, "s2", ["s1", "s2", "s3"]);
    const { wrapper, ui } = mountWithGame(VoteHistoryModal, { state });
    ui.toggleModal("voteHistory");
    await nextTick();
    const marked = wrapper
      .findAll('[data-test="vote-record"]')
      .map((row) => row.find('[data-test="vote-record-block"]').exists());
    expect(marked).toEqual([false, false, false, true]);
  });

  it("is for the storyteller only", async () => {
    const { wrapper, ui } = mountWithGame(VoteHistoryModal, {
      state: withHistory(),
      me: "p1",
    });
    ui.toggleModal("voteHistory");
    await nextTick();
    expect(wrapper.find(".modal").exists()).toBe(false);
  });

  it("clears the history", async () => {
    const { wrapper, ui, client } = mountWithGame(VoteHistoryModal, {
      state: withHistory(),
    });
    ui.toggleModal("voteHistory");
    await nextTick();
    expect(client.view.value.grimoire.voteHistory).toHaveLength(1);
    await wrapper.find(".clear").trigger("click");
    expect(client.view.value.grimoire.voteHistory).toEqual([]);
    expect(wrapper.findAll("tbody tr")).toHaveLength(0);
  });
});

describe("GameStateModal", () => {
  const open = async (options) => {
    const mounted = mountWithGame(GameStateModal, options);
    mounted.ui.toggleModal("gameState");
    await nextTick();
    return mounted;
  };

  it("exports the game from the view with the engine's exportGame", async () => {
    let state = st(seatedGame(), {
      type: "assignRole",
      seat: "s1",
      roleId: "imp",
      alignment: 2,
    });
    state = st(state, { type: "setDead", seat: "s2", isDead: true });
    const { wrapper } = await open({ state });
    const json = JSON.parse(wrapper.find("textarea").element.value);
    expect(json.script).toEqual({ editionId: state.public.script.edition.id });
    expect(json.seats).toHaveLength(4);
    expect(json.seats[1]).toMatchObject({ isDead: true });
    expect(json.grimoire.roles.s1).toEqual({ roleId: "imp", alignment: 2 });
  });

  it("loads an edited state through importGame", async () => {
    const { wrapper, client, ui } = await open({ state: seatedGame() });
    const json = JSON.parse(wrapper.find("textarea").element.value);
    json.seats[2].isDead = true;
    json.seats[3].label = "Zed";
    json.grimoire.roles.s3 = { roleId: "imp", alignment: 0 };
    json.grimoire.bluffs = ["washerwoman", null, "imp"];
    await wrapper.find("textarea").setValue(JSON.stringify(json));
    await wrapper.find(".button.demon").trigger("click");
    await flushPromises();

    const view = client.view.value;
    const { seats, seatsById } = view.public;
    expect(seats).toHaveLength(4);
    expect(view.grimoire.roles.s3.roleId).toBe("imp");
    expect(seatsById[seats[2]].isDead).toBe(true);
    expect(seatsById[seats[3]].label).toBe("Zed");
    expect(view.grimoire.bluffs).toEqual(["washerwoman", null, "imp"]);
    expect(ui.modals.gameState).toBe(false);
  });

  it("round-trips a game through export and import", async () => {
    let state = seatedGame();
    state = st(state, { type: "setEdition", editionId: "bmr" });
    state = st(state, { type: "assignRole", seat: "s1", roleId: "imp" });
    state = st(state, {
      type: "addReminder",
      seat: "s1",
      reminder: { roleId: "imp", text: "Dead" },
    });
    state = st(state, { type: "setAlignment", seat: "s1", alignment: 2 });
    state = st(state, { type: "setBluff", index: 0, roleId: "chef" });
    state = st(state, { type: "setTwoVotes", seat: "s2", hasTwoVotes: true });
    const { client: source } = mountWithGame(GameStateModal, { state });
    const json = gameToJson(source.view.value);

    const { client } = mountWithGame(GameStateModal);
    expect(await importGameJson(client, json)).toEqual({ ok: true });
    const view = client.view.value;
    expect(view.public.script.edition.id).toBe("bmr");
    expect(view.public.seats).toHaveLength(4);
    const [first, second] = view.public.seats;
    expect(view.grimoire.roles[first]).toEqual({ roleId: "imp", alignment: 2 });
    expect(view.grimoire.reminders[first]).toEqual([
      { roleId: "imp", text: "Dead" },
    ]);
    expect(view.public.seatsById[second].hasTwoVotes).toBe(true);
    expect(view.grimoire.bluffs[0]).toBe("chef");
    // and it is the saved game now
    expect(client.state.public.seats).toEqual(view.public.seats);
  });

  it("keeps the vote history when importing", async () => {
    const { client } = mountWithGame(GameStateModal, { state: withHistory() });
    const json = gameToJson(client.view.value);
    expect((await importGameJson(client, json)).ok).toBe(true);
    expect(client.view.value.grimoire.voteHistory).toHaveLength(1);
  });

  it("alerts on text that isn't JSON and keeps the game", async () => {
    const { wrapper, client } = await open({ state: seatedGame() });
    await wrapper.find("textarea").setValue("{ not json");
    await wrapper.find(".button.demon").trigger("click");
    await nextTick();
    expect(dialogs.queue).toHaveLength(1);
    expect(client.view.value.public.seats).toHaveLength(4);
  });

  it("refuses data the engine rejects, leaving the game untouched", async () => {
    const { client } = mountWithGame(GameStateModal, { state: seatedGame() });
    const before = client.state;
    const exported = JSON.parse(gameToJson(client.view.value));
    const tooMany = JSON.stringify({
      ...exported,
      seats: Array.from({ length: 21 }, (_, i) => ({
        ...exported.seats[0],
        id: `s${i + 1}`,
      })),
    });
    expect((await importGameJson(client, tooMany)).ok).toBe(false);
    expect(client.state).toEqual(before);
    expect((await importGameJson(client, "[]")).ok).toBe(false);
    expect((await importGameJson(client, "{")).ok).toBe(false);
    expect(
      (await importGameJson(client, '{"script":{"editionId":"nope"}}')).ok,
    ).toBe(false);
    expect(client.state).toEqual(before);
  });

  it("hides Load State from players", async () => {
    const { wrapper } = await open({ state: seatedGame(), me: "p1" });
    expect(wrapper.find(".button.demon").exists()).toBe(false);
  });

  it("copies the JSON", async () => {
    const write = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: write },
    });
    const { wrapper } = await open({ state: seatedGame() });
    await wrapper.find(".button.townsfolk").trigger("click");
    expect(write).toHaveBeenCalledWith(wrapper.find("textarea").element.value);
  });
});
