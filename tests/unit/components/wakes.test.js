import { describe, it, expect, beforeEach } from "vitest";
import TownSquare from "@/components/TownSquare.vue";
import Player from "@/components/Player.vue";
import WakePanel from "@/components/modals/WakePanel.vue";
import WakeOverlay from "@/components/WakeOverlay.vue";
import { reset, state as dialogs } from "@/utils/dialog";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

// Night wakes (#389): the storyteller's token menu entry and Wake panel, and
// the woken player's overlay. The engine's tests (tests/engine/wakes.test.ts,
// leaks.test.ts) cover who sees what.

const flush = () => new Promise((r) => setTimeout(r));
const st = as("st");
const night = () => must(seatedGame(), st, { type: "setPhase", time: "night" });
const $ = (wrapper, test) => wrapper.find(`[data-test="${test}"]`);
const $$ = (wrapper, test) => wrapper.findAll(`[data-test="${test}"]`);
const chips = (wrapper, test) =>
  $(wrapper, test)
    .findAll('[data-test="wake-chip"]')
    .map((c) => `${c.attributes("data-kind")}:${c.attributes("data-value")}`);

/** p1 woken with "This is the Demon" and Bob's seat. */
const woken = () =>
  must(night(), st, {
    type: "sendWake",
    seats: ["s1"],
    message: [
      { kind: "card", card: "thisIsDemon" },
      { kind: "seat", seat: "s2" },
    ],
  });

beforeEach(() => reset());

describe("the Wake token menu entry (#389)", () => {
  const seatEl = (wrapper, seat) =>
    wrapper
      .findAllComponents(Player)
      .find((p) => p.props("seat") === seat)
      .find(".player");

  it("opens the Wake panel for that seat's player", async () => {
    const { wrapper, ui } = mountWithGame(TownSquare, { state: night() });
    await seatEl(wrapper, "s2")
      .find('[data-test="seat-token"]')
      .trigger("click");
    await flush();
    await $(seatEl(wrapper, "s2"), "token-menu-wake").trigger("click");
    expect(ui.wakeSeats).toEqual(["s2"]);
  });

  it("isn't offered on an empty seat, or to players", async () => {
    const { wrapper } = mountWithGame(TownSquare, { state: night() });
    await seatEl(wrapper, "s4")
      .find('[data-test="seat-token"]')
      .trigger("click");
    await flush();
    expect($(seatEl(wrapper, "s4"), "token-menu-wake").exists()).toBe(false);
    const asPlayer = mountWithGame(TownSquare, { state: night(), me: "p1" });
    expect(
      asPlayer.wrapper.find('[data-test="token-menu-wake"]').exists(),
    ).toBe(false);
  });
});

describe("the storyteller's Wake panel (#389)", () => {
  const panel = (state = night(), seats = ["s1"]) =>
    mountWithGame(WakePanel, { state, ui: { wakeSeats: seats } });

  it("builds a message from chips and wakes the player with it", async () => {
    const { wrapper, client } = panel();
    expect($(wrapper, "wake-recipients").text()).toBe("Alice");
    await $(wrapper, "wake-add-card-thisIsDemon").trigger("click");
    await $(wrapper, "wake-add-player").trigger("click");
    const bob = $$(wrapper, "wake-picker-option").find(
      (o) => o.attributes("data-value") === "s2",
    );
    await bob.trigger("click");
    await $(wrapper, "wake-picker-done").trigger("click");
    await $(wrapper, "wake-add-number-3").trigger("click");
    await $(wrapper, "wake-add-reply-evil").trigger("click");
    await $(wrapper, "wake-add-custom").trigger("click");
    await $(wrapper, "wake-custom-text").setValue("  sleep well ");
    await $(wrapper, "wake-custom-form").trigger("submit");
    expect(chips(wrapper, "wake-message")).toEqual([
      "card:thisIsDemon",
      "seat:s2",
      "number:3",
      "reply:evil",
      "text:sleep well",
    ]);
    await $(wrapper, "wake-send").trigger("click");
    await flush();
    expect(client.state.wakes).toHaveLength(1);
    expect(client.state.wakes[0]).toMatchObject({
      to: "p1",
      open: true,
      content: {
        message: [
          { kind: "card", card: "thisIsDemon" },
          { kind: "seat", seat: "s2", name: "Bob" },
          { kind: "number", value: 3 },
          { kind: "reply", reply: "evil" },
          { kind: "text", text: "sleep well" },
        ],
      },
    });
    // the message empties and the night log shows the player waiting
    expect($(wrapper, "wake-log").exists()).toBe(true);
    expect(
      $$(wrapper, "wake-log-entry").map((e) => e.attributes("data-status")),
    ).toEqual(["waiting"]);
    expect($(wrapper, "wake-waiting").text()).toBe("1");
  });

  it("removes a chip when clicked, and clears the message with the trash button", async () => {
    const { wrapper } = panel();
    await $(wrapper, "wake-add-reply-yes").trigger("click");
    await $(wrapper, "wake-add-reply-no").trigger("click");
    await $$(wrapper, "wake-message-chip")[0].trigger("click");
    expect(chips(wrapper, "wake-message")).toEqual(["reply:no"]);
    await $(wrapper, "wake-clear-message").trigger("click");
    expect(chips(wrapper, "wake-message")).toEqual([]);
    expect($(wrapper, "wake-send").attributes("disabled")).toBeDefined();
  });

  it("adds characters from the script, or from every character", async () => {
    const { wrapper } = panel();
    await $(wrapper, "wake-add-character").trigger("click");
    const options = () =>
      $$(wrapper, "wake-picker-option").map((o) => o.attributes("data-value"));
    expect(options()).toContain("imp");
    expect(options()).not.toContain("vortox");
    await $(wrapper, "wake-picker-all-characters").setValue(true);
    expect(options()).toContain("vortox");
    await $(wrapper, "wake-picker-filter").setValue("vort");
    expect(options()).toEqual(["vortox"]);
    await $$(wrapper, "wake-picker-option")[0].trigger("click");
    await $(wrapper, "wake-picker-done").trigger("click");
    expect(chips(wrapper, "wake-message")).toEqual(["character:vortox"]);
  });

  it("wakes several players at once", async () => {
    const { wrapper, client, ui } = panel();
    await $(wrapper, "wake-add-recipient").trigger("click");
    const add = $$(wrapper, "wake-recipient-add").find(
      (b) => b.attributes("data-seat") === "s2",
    );
    await add.trigger("click");
    expect(ui.wakeSeats).toEqual(["s1", "s2"]);
    expect($(wrapper, "wake-recipients").text()).toBe("Alice and Bob");
    await $(wrapper, "wake-add-card-yourMinions").trigger("click");
    await $(wrapper, "wake-send").trigger("click");
    await flush();
    expect(client.state.wakes.map((w) => w.to)).toEqual(["p1", "p2"]);
  });

  it("shows answers in the night log, tells the storyteller, and dismisses", async () => {
    const { wrapper, client } = panel(woken());
    await $(wrapper, "wake-tab-log").trigger("click");
    expect($(wrapper, "wake-dismiss").exists()).toBe(true);
    client.act(as("p1"), {
      type: "answerWake",
      id: client.state.wakes[0].id,
      answer: [{ kind: "reply", reply: "yes" }],
    });
    await flush();
    expect(
      $$(wrapper, "wake-log-entry").map((e) => e.attributes("data-status")),
    ).toEqual(["answered"]);
    expect(chips(wrapper, "wake-log-entry")).toEqual(["reply:yes"]);
    expect(dialogs.toasts.map((t) => t.message)).toContain(
      "Alice answered: Yes",
    );
    expect($(wrapper, "wake-dismiss").exists()).toBe(false);
  });

  it("dismisses a wake nobody answered", async () => {
    const { wrapper, client } = panel(woken());
    await $(wrapper, "wake-tab-log").trigger("click");
    await $(wrapper, "wake-dismiss").trigger("click");
    await flush();
    expect(client.state.wakes[0].open).toBe(false);
    expect(
      $$(wrapper, "wake-log-entry").map((e) => e.attributes("data-status")),
    ).toEqual(["closed"]);
  });

  it("is never open for a player", () => {
    const { wrapper } = mountWithGame(WakePanel, {
      state: night(),
      me: "p1",
      ui: { wakeSeats: ["s1"] },
    });
    expect($(wrapper, "wake-send").exists()).toBe(false);
  });
});

describe("the woken player's overlay (#389)", () => {
  const overlay = (me = "p1", state = woken()) =>
    mountWithGame(WakeOverlay, { state, me });

  it("shows the woken player the message, and nobody else anything", () => {
    const { wrapper } = overlay();
    expect(wrapper.text()).toContain("The Storyteller woke you");
    expect(chips(wrapper, "wake-received")).toEqual([
      "card:thisIsDemon",
      "seat:s2",
    ]);
    expect($(wrapper, "wake-received").text()).toContain("This is the Demon");
    expect($(wrapper, "wake-received").text()).toContain("Bob");
    for (const me of ["p2", "st", "spec"]) {
      expect($(overlay(me).wrapper, "wake-overlay").exists()).toBe(false);
    }
  });

  it("answers with a quick reply, and closes", async () => {
    const { wrapper, client } = overlay();
    await $(wrapper, "wake-answer-gotIt").trigger("click");
    await flush();
    expect(client.state.wakes[0]).toMatchObject({
      open: false,
      content: { answer: [{ kind: "reply", reply: "gotIt" }] },
    });
    expect($(wrapper, "wake-overlay").exists()).toBe(false);
  });

  it("answers with players", async () => {
    const { wrapper, client } = overlay();
    await $(wrapper, "wake-answer-player").trigger("click");
    for (const seat of ["s2", "s3"]) {
      await $$(wrapper, "wake-picker-option")
        .find((o) => o.attributes("data-value") === seat)
        .trigger("click");
    }
    await $(wrapper, "wake-picker-done").trigger("click");
    await flush();
    expect(client.state.wakes[0].content.answer).toEqual([
      { kind: "seat", seat: "s2", name: "Bob" },
      { kind: "seat", seat: "s3", name: "Cara" },
    ]);
  });

  it("answers with a character, or custom text", async () => {
    const { wrapper, client } = overlay();
    await $(wrapper, "wake-answer-character").trigger("click");
    await $$(wrapper, "wake-picker-option")
      .find((o) => o.attributes("data-value") === "imp")
      .trigger("click");
    await $(wrapper, "wake-picker-done").trigger("click");
    await flush();
    expect(client.state.wakes[0].content.answer).toEqual([
      { kind: "character", role: "imp" },
    ]);

    client.act(st, {
      type: "sendWake",
      seats: ["s1"],
      message: [{ kind: "card", card: "makeChoice" }],
    });
    await flush();
    await $(wrapper, "wake-answer-custom").trigger("click");
    await $(wrapper, "wake-answer-text").setValue("Cara, please");
    await $(wrapper, "wake-answer-custom-form").trigger("submit");
    await flush();
    expect(client.state.wakes[1].content.answer).toEqual([
      { kind: "text", text: "Cara, please" },
    ]);
  });

  it("goes when the storyteller dismisses it", async () => {
    const { wrapper, client } = overlay();
    client.act(st, { type: "dismissWake", id: client.state.wakes[0].id });
    await flush();
    expect($(wrapper, "wake-overlay").exists()).toBe(false);
  });
});
