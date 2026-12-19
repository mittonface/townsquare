import { describe, it, expect } from "vitest";
import TownSquare from "@/components/TownSquare.vue";
import Player from "@/components/Player.vue";
import ShownGrimoireModal from "@/components/modals/ShownGrimoireModal.vue";
import { state as dialogs } from "@/utils/dialog";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

// Showing the Grimoire to one player (#353): the Spy's and the Widow's token
// menu, and the read-only Grimoire the player sees.

const flush = () => new Promise((r) => setTimeout(r));
const st = as("st");

/**
 * seatedGame() (st; p1..p3 in s1..s3; empty s4) at night: the Spy in s1,
 * the Imp in s2 (good-flipped), the Chef in s3 with a reminder, the Widow on
 * the empty s4, and two bluffs.
 */
function spyGame() {
  let s = seatedGame();
  s = must(s, st, { type: "assignRole", seat: "s1", roleId: "spy" });
  s = must(s, st, { type: "assignRole", seat: "s2", roleId: "imp" });
  s = must(s, st, { type: "setAlignment", seat: "s2", alignment: 1 });
  s = must(s, st, { type: "assignRole", seat: "s3", roleId: "chef" });
  s = must(s, st, { type: "assignRole", seat: "s4", roleId: "widow" });
  s = must(s, st, {
    type: "addReminder",
    seat: "s3",
    reminder: { roleId: "poisoner", text: "Poisoned" },
  });
  s = must(s, st, { type: "setBluff", index: 0, roleId: "monk" });
  s = must(s, st, { type: "setBluff", index: 2, roleId: "mayor" });
  s = must(s, st, { type: "setPhase", time: "night" });
  return s;
}

const seatEl = (wrapper, seat) =>
  wrapper
    .findAllComponents(Player)
    .find((p) => p.props("seat") === seat)
    .find(".player");
const clickToken = (wrapper, seat) =>
  seatEl(wrapper, seat).find('[data-test="seat-token"]').trigger("click");
const tokenMenu = (wrapper, seat) =>
  seatEl(wrapper, seat).find('[data-test="token-menu"]');
const items = (wrapper, seat) =>
  tokenMenu(wrapper, seat)
    .findAll("button")
    .map((b) => b.attributes("data-test"));

describe("Show Grimoire in the token menu (#353)", () => {
  it("is offered on the Spy's and the Widow's seat, when someone sits there", async () => {
    let state = spyGame();
    state = must(state, st, {
      type: "assignRole",
      seat: "s3",
      roleId: "widow",
    });
    const { wrapper } = mountWithGame(TownSquare, { state });
    for (const seat of ["s1", "s3"]) {
      await clickToken(wrapper, seat);
      expect(items(wrapper, seat), seat).toContain("token-menu-show-grimoire");
      expect(items(wrapper, seat), seat).toContain("token-menu-hide-grimoire");
    }
    // not the Imp's, nor the Widow on an empty seat
    for (const seat of ["s2", "s4"]) {
      await clickToken(wrapper, seat);
      expect(items(wrapper, seat), seat).not.toContain(
        "token-menu-show-grimoire",
      );
    }
  });

  it("isn't offered to players", async () => {
    const { wrapper } = mountWithGame(TownSquare, {
      state: spyGame(),
      me: "p2",
    });
    await clickToken(wrapper, "s1");
    expect(
      wrapper.find('[data-test="token-menu-show-grimoire"]').exists(),
    ).toBe(false);
  });

  it("shows the Spy the Grimoire in one click, then hides it", async () => {
    const { wrapper, client } = mountWithGame(TownSquare, {
      state: spyGame(),
    });
    await clickToken(wrapper, "s1");
    await tokenMenu(wrapper, "s1")
      .find('[data-test="token-menu-show-grimoire"]')
      .trigger("click");
    await flush();
    const state = client.state;
    expect(Object.keys(state.shownGrimoires)).toEqual(["p1"]);
    expect(state.shownGrimoires.p1.grimoire.roles.s2.roleId).toBe("imp");
    expect(tokenMenu(wrapper, "s1").exists()).toBe(false);
    expect(dialogs.toasts.map((t) => t.message)).toContain(
      "Showing the Grimoire to Alice",
    );
    // the storyteller's own view says nothing about it
    expect(client.view.value.shownGrimoire).toBeNull();

    await clickToken(wrapper, "s1");
    await tokenMenu(wrapper, "s1")
      .find('[data-test="token-menu-hide-grimoire"]')
      .trigger("click");
    await flush();
    expect(client.state.shownGrimoires).toEqual({});
  });
});

describe("the Grimoire a player is shown (#353)", () => {
  const shown = () => must(spyGame(), st, { type: "showGrimoire", seat: "s1" });

  it("shows the Spy every character, alignment, reminder and bluff", () => {
    const { wrapper } = mountWithGame(ShownGrimoireModal, {
      state: shown(),
      me: "p1",
    });
    expect(wrapper.text()).toContain("You are viewing the Grimoire");
    const seats = wrapper.findAll('[data-test="shown-grimoire-seat"]');
    expect(
      seats.map((s) => [
        s.attributes("data-seat"),
        s.attributes("data-role"),
        s.attributes("data-alignment"),
      ]),
    ).toEqual([
      ["s1", "spy", "0"],
      ["s2", "imp", "1"],
      ["s3", "chef", "0"],
      ["s4", "widow", "0"],
    ]);
    expect(seats[1].find(".token").attributes("aria-label")).toBe(
      "Bob: Imp (good)",
    );
    const reminders = wrapper.findAll('[data-test="shown-grimoire-reminder"]');
    expect(reminders.map((r) => r.text())).toEqual(["Poisoned"]);
    expect(
      wrapper
        .findAll('[data-test="shown-grimoire-bluff"]')
        .map((b) => b.attributes("data-role")),
    ).toEqual(["monk", "", "mayor"]);
  });

  it("shows nothing to anyone else", () => {
    for (const me of ["p2", "st"]) {
      const { wrapper } = mountWithGame(ShownGrimoireModal, {
        state: shown(),
        me,
      });
      expect(wrapper.find('[data-test="shown-grimoire-seat"]').exists()).toBe(
        false,
      );
      expect(wrapper.text()).not.toContain("You are viewing the Grimoire");
    }
  });

  it("closes for good with its Close button", async () => {
    const { wrapper, client } = mountWithGame(ShownGrimoireModal, {
      state: shown(),
      me: "p1",
    });
    await wrapper.find('[data-test="shown-grimoire-close"]').trigger("click");
    await flush();
    expect(client.state.shownGrimoires).toEqual({});
    expect(wrapper.find('[data-test="shown-grimoire-seat"]').exists()).toBe(
      false,
    );
  });

  it("closes with Escape", async () => {
    const { client } = mountWithGame(ShownGrimoireModal, {
      state: shown(),
      me: "p1",
    });
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await flush();
    expect(client.state.shownGrimoires).toEqual({});
  });

  it("goes at dawn", async () => {
    const { wrapper, client } = mountWithGame(ShownGrimoireModal, {
      state: shown(),
      me: "p1",
    });
    expect(wrapper.find('[data-test="shown-grimoire-seat"]').exists()).toBe(
      true,
    );
    client.act(st, { type: "setPhase", time: "day" });
    await flush();
    expect(wrapper.find('[data-test="shown-grimoire-seat"]').exists()).toBe(
      false,
    );
  });
});
