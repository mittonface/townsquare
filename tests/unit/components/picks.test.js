import { afterEach, describe, it, expect, vi } from "vitest";
import TownSquare from "@/components/TownSquare.vue";
import PickVote from "@/components/PickVote.vue";
import Player from "@/components/Player.vue";
import NpcsPanel from "@/components/layout/NpcsPanel.vue";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

// The pick vote (#355, #358): the Boomdandy's pointing and the Fiddler's
// pick-a-winner, on the town square and in the middle panel.

const flush = () => new Promise((r) => setTimeout(r));
const st = as("st");

/** seatedGame() with the Boomdandy on s2 and the Fiddler in play. */
function game() {
  let s = seatedGame();
  s = must(s, st, { type: "assignRole", seat: "s2", roleId: "boomdandy" });
  s = must(s, st, { type: "addNpc", roleId: "fiddler" });
  return s;
}

const seatEl = (wrapper, seat) =>
  wrapper
    .findAllComponents(Player)
    .find((p) => p.props("seat") === seat)
    .find(".player");

afterEach(() => {
  vi.useRealTimers();
});

describe("the Boomdandy vote (#355)", () => {
  it("starts from the Boomdandy's token menu", async () => {
    const { wrapper, client } = mountWithGame(TownSquare, { state: game() });
    await seatEl(wrapper, "s2")
      .find('[data-test="seat-token"]')
      .trigger("click");
    await seatEl(wrapper, "s2")
      .find('[data-test="token-menu-boomdandy-vote"]')
      .trigger("click");
    await flush();
    expect(client.view.value.public.pick).toMatchObject({
      kind: "boomdandy",
      remaining: 10,
    });
    // no other seat's token offers it
    await seatEl(wrapper, "s1")
      .find('[data-test="seat-token"]')
      .trigger("click");
    expect(
      wrapper.find('[data-test="token-menu-boomdandy-vote"]').exists(),
    ).toBe(false);
  });

  it("a player points by clicking a seat, and everyone sees it live", async () => {
    const state = must(game(), st, { type: "startPick", kind: "boomdandy" });
    const { wrapper, client } = mountWithGame(TownSquare, { state, me: "p1" });
    const button = seatEl(wrapper, "s3").find('[data-test="pick-button"]');
    expect(button.attributes("aria-label")).toBe("Point at Cara");
    await button.trigger("click");
    await flush();
    expect(client.view.value.public.pick.picks).toEqual({ s1: "s3" });
    expect(seatEl(wrapper, "s3").find('[data-test="pick-count"]').text()).toBe(
      "1",
    );
    expect(
      seatEl(wrapper, "s3")
        .find('[data-test="pick-button"]')
        .attributes("aria-pressed"),
    ).toBe("true");
    // the arrow from p1's seat to Cara's
    const arrows = wrapper.findAll('[data-test="pick-arrow"]');
    expect(
      arrows.map((a) => [a.attributes("data-from"), a.attributes("data-to")]),
    ).toEqual([["s1", "s3"]]);
    // a second click takes it back
    await seatEl(wrapper, "s3")
      .find('[data-test="pick-button"]')
      .trigger("click");
    await flush();
    expect(client.view.value.public.pick.picks).toEqual({});
  });

  it("the storyteller sees counts but no pick buttons", async () => {
    let state = must(game(), st, { type: "startPick", kind: "boomdandy" });
    state = must(state, as("p2"), { type: "pick", seat: "s2", target: "s1" });
    const { wrapper } = mountWithGame(TownSquare, { state });
    expect(wrapper.find('[data-test="pick-button"]').exists()).toBe(false);
    expect(seatEl(wrapper, "s1").find('[data-test="pick-count"]').text()).toBe(
      "1",
    );
  });

  it("counts 10 down to 1, then locks and shows the result", async () => {
    vi.useFakeTimers();
    const { wrapper, client } = mountWithGame(PickVote, {
      state: game(),
      me: "p1",
    });
    // started through the local client, which runs the clock as the server would
    client.act(st, { type: "startPick", kind: "boomdandy" });
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-test="pick-countdown"]').text()).toBe("10");
    expect(wrapper.find('[data-test="pick-title"]').text()).toBe(
      "Boomdandy vote",
    );
    // the Boomdandy's pointing is on the seats, not in the panel
    expect(wrapper.find('[data-test="pick-candidates"]').exists()).toBe(false);
    client.act(as("p1"), { type: "pick", seat: "s1", target: "s2" });
    client.act(as("p3"), { type: "pick", seat: "s3", target: "s2" });
    vi.advanceTimersByTime(3000);
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-test="pick-countdown"]').text()).toBe("7");
    vi.advanceTimersByTime(7000);
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-test="pick-countdown"]').exists()).toBe(false);
    expect(wrapper.find('[data-test="pick-locked"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="pick-result"]').text()).toBe(
      "Most pointed at: Bob (2)",
    );
    // nobody is killed: the storyteller resolves it
    expect(client.view.value.public.seatsById.s2.isDead).toBe(false);
  });

  it("plays the countdown sound from 3, once", async () => {
    vi.useFakeTimers();
    const { wrapper, client } = mountWithGame(PickVote, { state: game() });
    client.act(st, { type: "startPick", kind: "boomdandy" });
    vi.advanceTimersByTime(6000); // 4
    await wrapper.vm.$nextTick();
    expect(wrapper.find("audio").exists()).toBe(false);
    vi.advanceTimersByTime(1000); // 3
    await wrapper.vm.$nextTick();
    expect(wrapper.find("audio").exists()).toBe(true);
    vi.advanceTimersByTime(3000); // locked
    await wrapper.vm.$nextTick();
    expect(wrapper.find("audio").exists()).toBe(true);
  });

  it("the storyteller restarts and closes it", async () => {
    const state = must(game(), st, { type: "startPick", kind: "boomdandy" });
    const { wrapper, client } = mountWithGame(PickVote, { state });
    client.act(as("p1"), { type: "pick", seat: "s1", target: "s2" });
    await wrapper.find('[data-test="pick-restart"]').trigger("click");
    await flush();
    expect(client.view.value.public.pick.picks).toEqual({});
    expect(wrapper.find('[data-test="pick-close"]').text()).toContain("Cancel");
    await wrapper.find('[data-test="pick-close"]').trigger("click");
    await flush();
    expect(client.view.value.public.pick).toBeNull();
  });
});

describe("the Fiddler vote (#358)", () => {
  it("starts from the Fiddler's NPC menu, then two clicked contenders", async () => {
    const {
      wrapper: panel,
      ui,
      client,
    } = mountWithGame(NpcsPanel, {
      state: game(),
    });
    await panel
      .find('[data-test="npc"][data-role="fiddler"] .token-wrap')
      .trigger("click");
    await panel.find('[data-test="npc-menu-fiddler-vote"]').trigger("click");
    expect(ui.pickSetup).toEqual({ kind: "fiddler", contenders: [] });
    expect(panel.find('[data-test="npc-menu"]').exists()).toBe(false);

    // the town square, sharing the same client and store
    const square = mountWithGame(TownSquare, { state: client.state });
    square.ui.pickSetup = { kind: "fiddler", contenders: [] };
    await square.wrapper.vm.$nextTick();
    const contender = (seat) =>
      seatEl(square.wrapper, seat).find('[data-test="pick-contender"]');
    await contender("s3").trigger("click");
    expect(square.ui.pickSetup.contenders).toEqual(["s3"]);
    expect(contender("s3").attributes("aria-pressed")).toBe("true");
    await contender("s1").trigger("click");
    await flush();
    expect(square.ui.pickSetup).toBeNull();
    expect(square.client.view.value.public.pick).toMatchObject({
      kind: "fiddler",
      candidates: ["s1", "s3"],
    });
    // only the contenders can be picked
    expect(
      seatEl(square.wrapper, "s2").find('[data-test="pick-seat"]').exists(),
    ).toBe(false);
  });

  it("the panel prompts for the contenders and can cancel", async () => {
    const { wrapper, ui } = mountWithGame(PickVote, { state: game() });
    ui.pickSetup = { kind: "fiddler", contenders: ["s1"] };
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-test="pick-setup"]').text()).toContain("1 of 2");
    await wrapper.find('[data-test="pick-setup-cancel"]').trigger("click");
    expect(ui.pickSetup).toBeNull();
  });

  it("shows Used on the Fiddler after a run", async () => {
    let state = must(game(), st, {
      type: "startPick",
      kind: "fiddler",
      contenders: ["s1", "s2"],
    });
    state = must(state, st, { type: "endPick" });
    const { wrapper } = mountWithGame(NpcsPanel, { state, me: "p1" });
    expect(
      wrapper
        .find('[data-test="npc"][data-role="fiddler"] [data-test="npc-used"]')
        .exists(),
    ).toBe(true);
    // a player's click opens no menu
    await wrapper
      .find('[data-test="npc"][data-role="fiddler"] .token-wrap')
      .trigger("click");
    expect(wrapper.find('[data-test="npc-menu"]').exists()).toBe(false);
  });

  it("players choose a winner from the panel", async () => {
    const state = must(game(), st, {
      type: "startPick",
      kind: "fiddler",
      contenders: ["s1", "s3"],
    });
    const { wrapper, client } = mountWithGame(PickVote, { state, me: "p2" });
    expect(wrapper.find('[data-test="pick-title"]').text()).toBe(
      "Fiddler vote",
    );
    const names = wrapper
      .findAll('[data-test="pick-candidate"]')
      .map((c) => c.attributes("data-seat"));
    expect(names).toEqual(["s1", "s3"]);
    await wrapper
      .find('[data-test="pick-candidate"][data-seat="s3"] button')
      .trigger("click");
    await flush();
    expect(client.view.value.public.pick.picks).toEqual({ s2: "s3" });
    expect(
      wrapper
        .find(
          '[data-test="pick-candidate"][data-seat="s3"] [data-test="pick-candidate-count"]',
        )
        .text(),
    ).toBe("1 vote");
  });
});
