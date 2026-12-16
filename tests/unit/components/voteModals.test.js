import { describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import GameStateModal from "@/components/modals/GameStateModal.vue";
import VoteHistoryModal from "@/components/modals/VoteHistoryModal.vue";
import { state as dialogs } from "@/utils/dialog";
import { exportGame, importGame } from "@/game";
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
  return st(state, { type: "endNomination" });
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
    expect(cells[0]).toBe("Alice");
    expect(cells[1]).toBe("Bob");
    expect(cells[2]).toBe("execution");
    expect(cells[3]).toBe("2");
    expect(cells[4]).toBe("2");
    expect(cells[5]).toBe("Cara, Alice");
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

  it("exports the game from the view", async () => {
    let state = st(seatedGame(), {
      type: "assignRole",
      seat: "s1",
      roleId: "imp",
    });
    state = st(state, { type: "setDead", seat: "s2", isDead: true });
    const { wrapper } = await open({ state });
    const json = JSON.parse(wrapper.find("textarea").element.value);
    expect(json.edition).toEqual({ id: state.public.script.edition.id });
    expect(json.roles).toBe("");
    expect(json.players).toHaveLength(4);
    expect(json.players[0]).toMatchObject({ name: "Alice", role: "imp" });
    expect(json.players[1]).toMatchObject({ name: "Bob", isDead: true });
  });

  it("loads an edited state", async () => {
    const { wrapper, client, ui } = await open({ state: seatedGame() });
    const json = JSON.parse(wrapper.find("textarea").element.value);
    json.players[2].role = "imp";
    json.players[2].isDead = true;
    json.players[3].name = "Zed";
    json.bluffs = ["washerwoman", "", "imp"];
    await wrapper.find("textarea").setValue(JSON.stringify(json));
    await wrapper.find(".button.demon").trigger("click");

    const view = client.view.value;
    const { seats, seatsById } = view.public;
    expect(seats).toHaveLength(4);
    expect(view.grimoire.roles[seats[2]].roleId).toBe("imp");
    expect(seatsById[seats[2]].isDead).toBe(true);
    expect(seatsById[seats[3]].label).toBe("Zed");
    expect(view.grimoire.bluffs).toEqual(["washerwoman", null, "imp"]);
    expect(ui.modals.gameState).toBe(false);
  });

  it("round-trips a game through export and import", () => {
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
    const json = exportGame(source.view.value);

    const { client } = mountWithGame(GameStateModal);
    expect(importGame(client, json)).toEqual({ ok: true });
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

  it("keeps the vote history when importing", () => {
    const { client } = mountWithGame(GameStateModal, { state: withHistory() });
    const json = exportGame(client.view.value);
    expect(importGame(client, json).ok).toBe(true);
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

  it("refuses data the engine rejects, leaving the game untouched", () => {
    const { client } = mountWithGame(GameStateModal, { state: seatedGame() });
    const before = client.state;
    const tooMany = JSON.stringify({
      edition: { id: "tb" },
      players: Array.from({ length: 21 }, (_, i) => ({ name: `P${i}` })),
    });
    const result = importGame(client, tooMany);
    expect(result.ok).toBe(false);
    expect(client.state).toEqual(before);
    expect(importGame(client, "[]").ok).toBe(false);
    expect(importGame(client, '{"edition":{"id":"nope"}}').ok).toBe(false);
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
