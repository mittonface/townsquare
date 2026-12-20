import { describe, it, expect, vi } from "vitest";
import { h } from "vue";
import TownSquare from "@/components/TownSquare.vue";
import BluffsPanel from "@/components/layout/BluffsPanel.vue";
import NpcsPanel from "@/components/layout/NpcsPanel.vue";
import Player from "@/components/Player.vue";
import RoleModal from "@/components/modals/RoleModal.vue";
import ReminderModal from "@/components/modals/ReminderModal.vue";
import { state as dialogs, settle } from "@/utils/dialog";
import {
  as,
  must,
  mountWithGame,
  seatedGame,
  SYSTEM,
} from "../../helpers/game.ts";
import { signIn } from "../../helpers/account.ts";

// Group A of the engine migration: the town square, its seats and the role
// and reminder modals read useGame().view and change the game only through
// engine commands (docs/design/ui-engine-migration.md).

const flush = () => new Promise((r) => setTimeout(r));
const st = as("st");

/**
 * seatedGame() (st; p1..p3 in s1..s3; empty s4 "Dan") with a grimoire:
 * s1 imp (evil-flipped), s2 washerwoman told to p2, a reminder on s1,
 * a chef bluff and the Angel in play.
 */
function grimoireGame() {
  let s = seatedGame();
  s = must(s, st, { type: "assignRole", seat: "s1", roleId: "imp" });
  s = must(s, st, { type: "setAlignment", seat: "s1", alignment: 1 });
  s = must(s, st, { type: "assignRole", seat: "s2", roleId: "washerwoman" });
  s = must(s, st, {
    type: "addReminder",
    seat: "s1",
    reminder: { roleId: "imp", text: "SECRET-REMINDER" },
  });
  s = must(s, st, { type: "setBluff", index: 0, roleId: "chef" });
  s = must(s, st, { type: "addNpc", roleId: "angel" });
  s = must(s, st, { type: "tellPlayer", member: "p2", roleId: "washerwoman" });
  return s;
}

const seatEl = (wrapper, seat) =>
  wrapper
    .findAllComponents(Player)
    .find((p) => p.props("seat") === seat)
    .find(".player");

const openMenu = async (wrapper, seat) => {
  if (!seatEl(wrapper, seat).find(".menu").exists()) {
    await seatEl(wrapper, seat)
      .find('[data-test="seat-name"]')
      .trigger("click");
  }
  return seatEl(wrapper, seat).find(".menu");
};

const tokenMenu = (wrapper, seat) =>
  seatEl(wrapper, seat).find('[data-test="token-menu"]');

/** The token, then its menu's Change Character (#290): the role modal. */
const chooseCharacter = async (wrapper, seat) => {
  await seatEl(wrapper, seat).find('[data-test="seat-token"]').trigger("click");
  await tokenMenu(wrapper, seat)
    .find('[data-test="token-menu-character"]')
    .trigger("click");
};

/** The town square with the BLUFFS and NPCS panels (#148) beside it. */
const WithPanels = {
  render: () => h("div", [h(TownSquare), h(BluffsPanel), h(NpcsPanel)]),
};

const menuItem = async (wrapper, seat, cls) =>
  (await openMenu(wrapper, seat)).find(`.${cls}`);

describe("TownSquare: the storyteller's grimoire", () => {
  it("renders every seat with names, roles, reminders, bluffs and NPCs", () => {
    let state = grimoireGame();
    state = must(state, st, { type: "addSeat" });
    const { wrapper } = mountWithGame(WithPanels, { state });
    const players = wrapper.findAllComponents(Player);
    expect(players.map((p) => p.props("seat"))).toEqual(
      state.public.seats.slice(),
    );
    const names = wrapper.findAll(".player > .name span:first-child");
    expect(names.map((n) => n.text())).toEqual([
      "Alice",
      "Bob",
      "Cara",
      "Dan",
      "Seat 5",
    ]);
    expect(wrapper.findAll(".player > .name")[4].classes()).toContain(
      "unnamed",
    );
    expect(seatEl(wrapper, "s1").classes()).toEqual(
      expect.arrayContaining(["demon", "alignment-1"]),
    );
    expect(wrapper.text()).toContain("SECRET-REMINDER");
    expect(wrapper.find('[data-test="bluffs-panel"]').text()).toContain(
      "Demon may bluff",
    );
    expect(wrapper.find('[data-test="bluff"] .token').classes()).toContain(
      "chef",
    );
    expect(wrapper.find('[data-test="npc"] .token').classes()).toContain(
      "angel",
    );
    // night order badges are the storyteller's
    expect(seatEl(wrapper, "s1").find(".night-order").exists()).toBe(true);
    expect(wrapper.find("#townsquare").classes()).not.toContain("spectator");
  });

  it("follows the public view toggle", async () => {
    const { wrapper, ui } = mountWithGame(TownSquare, {
      state: grimoireGame(),
    });
    expect(wrapper.find("#townsquare").classes()).not.toContain("public");
    ui.toggleGrimoire(true);
    await wrapper.vm.$nextTick();
    expect(wrapper.find("#townsquare").classes()).toContain("public");
  });

  it("swaps two seats by id", async () => {
    const { wrapper, client } = mountWithGame(TownSquare, {
      state: seatedGame(),
    });
    await (await menuItem(wrapper, "s1", "swap-player")).trigger("click");
    expect(wrapper.findAll("li.from")).toHaveLength(1);
    await seatEl(wrapper, "s3").find(".overlay .swap").trigger("click");
    await flush();
    expect(client.view.value.public.seats).toEqual(["s3", "s2", "s1", "s4"]);
    expect(wrapper.findAll("li.from")).toHaveLength(0);
  });

  it("moves a seat to another position", async () => {
    const { wrapper, client } = mountWithGame(TownSquare, {
      state: seatedGame(),
    });
    await (await menuItem(wrapper, "s1", "move-player")).trigger("click");
    await seatEl(wrapper, "s3").find(".overlay .move").trigger("click");
    await flush();
    expect(client.view.value.public.seats).toEqual(["s2", "s3", "s1", "s4"]);
  });

  it("removes an empty seat after confirming", async () => {
    const { wrapper, client } = mountWithGame(TownSquare, {
      state: seatedGame(),
    });
    await (await menuItem(wrapper, "s4", "remove-player")).trigger("click");
    expect(dialogs.queue[0]).toMatchObject({
      type: "confirm",
      message: "Do you really want to remove Dan?",
    });
    settle(true);
    await flush();
    expect(client.view.value.public.seats).toEqual(["s1", "s2", "s3"]);
  });

  it("removes an occupied seat only by unseating its player, said explicitly", async () => {
    const { wrapper, client } = mountWithGame(TownSquare, {
      state: seatedGame(),
    });
    await (await menuItem(wrapper, "s2", "remove-player")).trigger("click");
    expect(dialogs.queue[0].type).toBe("confirm");
    expect(dialogs.queue[0].message).toMatch(
      /^Bob is sitting in this seat. Unseat them/,
    );
    settle(true);
    await flush();
    expect(client.view.value.public.seats).toEqual(["s1", "s3", "s4"]);
    // Bob is still in the game, unseated
    expect(client.view.value.members.map((m) => m.id)).toContain("p2");
  });

  it("keeps the seat when removal is cancelled", async () => {
    const { wrapper, client } = mountWithGame(TownSquare, {
      state: seatedGame(),
    });
    await (await menuItem(wrapper, "s2", "remove-player")).trigger("click");
    settle(false);
    await flush();
    expect(client.view.value.public.seats).toHaveLength(4);
  });

  it("starts a nomination with nominate", async () => {
    const { wrapper, client } = mountWithGame(TownSquare, {
      state: seatedGame(),
    });
    await (await menuItem(wrapper, "s1", "start-nomination")).trigger("click");
    expect(wrapper.findAllComponents(Player)[0].props("isNominating")).toBe(
      true,
    );
    await seatEl(wrapper, "s2").find(".overlay .nominate").trigger("click");
    await flush();
    expect(client.view.value.public.nomination).toMatchObject({
      nominator: "s1",
      nominee: "s2",
    });
    expect(wrapper.find("#townsquare").classes()).toContain("vote");
  });

  it("toasts the engine's refusal to reorder during a vote", async () => {
    const state = must(seatedGame(), st, {
      type: "nominate",
      nominator: "s1",
      nominee: "s2",
    });
    const { wrapper, client } = mountWithGame(TownSquare, { state });
    const swap = await menuItem(wrapper, "s1", "swap-player");
    expect(swap.classes()).toContain("disabled");
    await swap.trigger("click");
    await seatEl(wrapper, "s3").find(".overlay .swap").trigger("click");
    await flush();
    expect(client.view.value.public.seats).toEqual(["s1", "s2", "s3", "s4"]);
    expect(dialogs.toasts.at(-1)).toMatchObject({ type: "error" });
  });

  it("removes an NPC from its token menu", async () => {
    const { wrapper, client } = mountWithGame(NpcsPanel, {
      state: grimoireGame(),
    });
    // a click opens the token's menu (#358); Remove removes it
    await wrapper.find('[data-test="npc"] .token-wrap').trigger("click");
    expect(client.view.value.public.npcs).toEqual(["angel"]);
    expect(wrapper.find('[data-test="npc-menu-restore-votes"]').exists()).toBe(
      false,
    );
    await wrapper.find('[data-test="npc-menu-remove"]').trigger("click");
    await flush();
    expect(client.view.value.public.npcs).toEqual([]);
  });

  describe("the Ferryman's token menu (#357)", () => {
    function ferrymanGame() {
      let s = must(grimoireGame(), st, { type: "addNpc", roleId: "ferryman" });
      for (const seat of ["s1", "s2"]) {
        s = must(s, st, { type: "setDead", seat, isDead: true });
        s = must(s, st, { type: "setGhostVoteUsed", seat, used: true });
      }
      return s;
    }
    const openFerryman = async (wrapper) => {
      await wrapper.find('[data-role="ferryman"] .token-wrap').trigger("click");
    };

    it("restores every dead seat's vote token and tells everyone", async () => {
      const { wrapper, client } = mountWithGame(NpcsPanel, {
        state: ferrymanGame(),
      });
      await openFerryman(wrapper);
      expect(
        wrapper.find('[data-test="npc-menu-announce"]').element.checked,
      ).toBe(true);
      await wrapper
        .find('[data-test="npc-menu-restore-votes"]')
        .trigger("click");
      await flush();
      const { seatsById, ghostVotesRestored } = client.view.value.public;
      expect(seatsById.s1.ghostVoteUsed).toBe(false);
      expect(seatsById.s2.ghostVoteUsed).toBe(false);
      expect(ghostVotesRestored).not.toBeNull();
      expect(wrapper.find('[data-test="npc-menu"]').exists()).toBe(false);
    });

    it("can restore without telling everyone", async () => {
      const { wrapper, client } = mountWithGame(NpcsPanel, {
        state: ferrymanGame(),
      });
      await openFerryman(wrapper);
      await wrapper.find('[data-test="npc-menu-announce"]').setValue(false);
      await wrapper
        .find('[data-test="npc-menu-restore-votes"]')
        .trigger("click");
      await flush();
      expect(client.view.value.public.seatsById.s1.ghostVoteUsed).toBe(false);
      expect(client.view.value.public.ghostVotesRestored).toBeNull();
    });

    it("gives players no menu", async () => {
      const { wrapper } = mountWithGame(NpcsPanel, {
        state: ferrymanGame(),
        me: "p1",
      });
      await openFerryman(wrapper);
      expect(wrapper.find('[data-test="npc-menu"]').exists()).toBe(false);
    });
  });

  it("opens the role modal for a seat and for a bluff slot", async () => {
    const { wrapper, ui } = mountWithGame(WithPanels, {
      state: grimoireGame(),
    });
    await chooseCharacter(wrapper, "s3");
    expect(ui.modals.role).toBe(true);
    expect(wrapper.findComponent(RoleModal).props()).toEqual({
      seat: "s3",
      bluff: null,
    });
    ui.toggleModal();
    await wrapper.findAll('[data-test="bluff"]')[2].trigger("click");
    expect(ui.modals.role).toBe(true);
    expect(wrapper.findComponent(RoleModal).props()).toEqual({
      seat: null,
      bluff: 2,
    });
  });

  it("opens the reminder modal for a seat", async () => {
    const { wrapper, ui } = mountWithGame(TownSquare, {
      state: grimoireGame(),
    });
    await seatEl(wrapper, "s2")
      .element.parentElement.querySelector(".reminder.add")
      .click();
    expect(ui.modals.reminder).toBe(true);
    expect(wrapper.findComponent(ReminderModal).props("seat")).toBe("s2");
  });
});

describe("TownSquare: a player's view", () => {
  it("never shows grimoire data", () => {
    const { wrapper } = mountWithGame(WithPanels, {
      state: grimoireGame(),
      me: "p1",
    });
    const html = wrapper.html();
    expect(html).not.toContain("SECRET-REMINDER");
    expect(html).not.toMatch(/\bimp\b/);
    expect(html).not.toMatch(/\bchef\b/);
    expect(html).not.toMatch(/washerwoman/);
    expect(wrapper.find(".night-order").exists()).toBe(false);
    expect(wrapper.find('[data-test="bluffs-panel"]').text()).toContain(
      "not in play",
    );
    expect(wrapper.find("#townsquare").classes()).toContain("spectator");
  });

  it("shows a player what they were told on their own seat", () => {
    const { wrapper } = mountWithGame(TownSquare, {
      state: grimoireGame(),
      me: "p2",
    });
    expect(seatEl(wrapper, "s2").find(".token").classes()).toContain(
      "washerwoman",
    );
    expect(seatEl(wrapper, "s2").classes()).toContain("you");
    expect(wrapper.html()).not.toMatch(/\bimp\b/);
  });

  it("hides storyteller controls from players", async () => {
    const { wrapper, client } = mountWithGame(TownSquare, {
      state: seatedGame(),
      me: "p1",
    });
    const menu = await openMenu(wrapper, "s2");
    expect(menu.find(".remove-player").exists()).toBe(false);
    expect(menu.find(".swap-player").exists()).toBe(false);
    expect(menu.find(".start-nomination").exists()).toBe(false);
    expect(menu.find(".change-pronouns").exists()).toBe(false);
    expect(menu.find(".claim-seat").text()).toBe("Seat Occupied");
    const before = client.view.value;
    await seatEl(wrapper, "s2").find(".shroud").trigger("click");
    await flush();
    expect(client.view.value).toBe(before);
  });

  it("claims and leaves a seat", async () => {
    const { wrapper, client } = mountWithGame(TownSquare, {
      state: seatedGame(),
      me: "p1",
    });
    const claim = await menuItem(wrapper, "s4", "claim-seat");
    expect(claim.text()).toBe("Claim seat");
    await claim.trigger("click");
    await flush();
    expect(client.view.value.public.seatsById.s4.occupant).toBe("p1");
    expect(client.view.value.public.seatsById.s1.occupant).toBeNull();
    const vacate = await menuItem(wrapper, "s4", "claim-seat");
    expect(vacate.text()).toBe("Leave Seat");
    await vacate.trigger("click");
    await flush();
    expect(client.view.value.public.seatsById.s4.occupant).toBeNull();
  });

  it("sits in an empty, unnamed seat with one click and shows their name", async () => {
    const state = must(seatedGame(), st, { type: "addSeat" }); // s5
    const { wrapper, client } = mountWithGame(TownSquare, { state, me: "p1" });
    // an unnamed empty seat shows its number, and players are told to click
    expect(seatEl(wrapper, "s5").find('[data-test="seat-name"]').text()).toBe(
      "Seat 5Click to claim",
    );
    // only empty seats offer it
    expect(seatEl(wrapper, "s2").find("[data-test=claim-seat]").exists()).toBe(
      false,
    );
    await seatEl(wrapper, "s5").find("[data-test=claim-seat]").trigger("click");
    await flush();
    expect(client.view.value.public.seatsById.s5.occupant).toBe("p1");
    expect(seatEl(wrapper, "s5").find('[data-test="seat-name"]').text()).toBe(
      "Alice",
    );
    expect(seatEl(wrapper, "s5").find("[data-test=claim-seat]").exists()).toBe(
      false,
    );
  });

  it("raises their own hand, but sets no seat pronouns (#307: they come from the account)", async () => {
    const { wrapper, client } = mountWithGame(TownSquare, {
      state: seatedGame(),
      me: "p1",
    });
    await (await menuItem(wrapper, "s1", "raise-hand")).trigger("click");
    await flush();
    expect(client.view.value.public.seatsById.s1.handRaised).toBe(true);
    expect((await menuItem(wrapper, "s1", "change-pronouns")).exists()).toBe(
      false,
    );
  });

  it("opens their account's pronouns from their own seat's menu (#307)", async () => {
    const { wrapper, client } = mountWithGame(TownSquare, {
      state: seatedGame(),
      me: "p1",
    });
    const account = signIn();
    await flush();
    const before = client.view.value.version;
    await (await menuItem(wrapper, "s1", "change-pronouns")).trigger("click");
    await flush();
    expect(account.signInReason).toBe("account");
    expect(account.accountFocus).toBe("pronouns");
    // nothing sent to the game: the account carries them
    expect(client.view.value.version).toBe(before);
    // nobody else's seat offers it
    for (const seat of ["s2", "s4"]) {
      expect((await menuItem(wrapper, seat, "change-pronouns")).exists()).toBe(
        false,
      );
    }
  });

  it("shows each player's account pronouns under their name, and an empty seat's note (#307)", async () => {
    let state = must(seatedGame(), SYSTEM, {
      type: "setMemberPronouns",
      member: "p2",
      pronouns: "he/him",
    });
    state = must(state, SYSTEM, {
      type: "setMemberPronouns",
      member: "p3",
      pronouns: '<img src=x onerror="alert(1)">',
    });
    state = must(state, st, {
      type: "setPronouns",
      seat: "s4",
      pronouns: "they/them",
    });
    const { wrapper } = mountWithGame(TownSquare, { state, me: "p1" });
    const pronouns = (seat) =>
      seatEl(wrapper, seat).find('[data-test="seat-pronouns"]');
    expect(pronouns("s1").exists()).toBe(false);
    expect(pronouns("s2").text()).toBe("he/him");
    expect(pronouns("s4").text()).toBe("they/them");
    // untrusted text stays text
    expect(pronouns("s3").text()).toBe('<img src=x onerror="alert(1)">');
    expect(pronouns("s3").find("img").exists()).toBe(false);
  });

  it("votes with the seat menu's Raise Hand during a nomination (#291)", async () => {
    const state = must(seatedGame(), st, {
      type: "nominate",
      nominator: "s2",
      nominee: "s3",
    });
    const { wrapper, client } = mountWithGame(TownSquare, { state, me: "p1" });
    const item = await menuItem(wrapper, "s1", "raise-hand");
    expect(item.exists()).toBe(true);
    await item.trigger("click");
    await flush();
    expect(client.view.value.ballots.votes).toEqual({ s1: 1 });
    expect(client.view.value.public.seatsById.s1.handRaised).toBe(false);
    expect(seatEl(wrapper, "s1").classes()).toContain("hand-raised");
    expect(seatEl(wrapper, "s1").classes()).toContain("vote-yes");
  });

  it("offers no rename for a seat with a player: names come from accounts", async () => {
    const mine = mountWithGame(TownSquare, { state: seatedGame(), me: "p1" });
    expect((await menuItem(mine.wrapper, "s1", "rename")).exists()).toBe(false);
    const teller = mountWithGame(TownSquare, { state: seatedGame(), me: "st" });
    expect((await menuItem(teller.wrapper, "s1", "rename")).exists()).toBe(
      false,
    );
  });

  it("shows other players' secret ballots as hidden while voting", () => {
    let state = must(seatedGame(), st, {
      type: "setSetting",
      key: "secretVote",
      value: true,
    });
    state = must(state, st, {
      type: "nominate",
      nominator: "s1",
      nominee: "s2",
    });
    state = must(state, st, { type: "startVote", countdown: false });
    const { wrapper } = mountWithGame(TownSquare, { state, me: "p1" });
    expect(seatEl(wrapper, "s2").classes()).toContain("vote-hidden");
    expect(seatEl(wrapper, "s1").classes()).not.toContain("vote-hidden");
  });
});

describe("Player: seat status (storyteller)", () => {
  const mountSeat = (state = seatedGame(), ui = {}) =>
    mountWithGame(Player, { state, props: { seat: "s1" }, ui });

  it("toggles death in the grimoire and clears a used ghost vote", async () => {
    let state = must(seatedGame(), st, {
      type: "setDead",
      seat: "s1",
      isDead: true,
    });
    state = must(state, st, {
      type: "setGhostVoteUsed",
      seat: "s1",
      used: true,
    });
    const { wrapper, client } = mountSeat(state);
    expect(wrapper.find(".player").classes()).toEqual(
      expect.arrayContaining(["dead", "no-vote"]),
    );
    await wrapper.find(".shroud").trigger("click");
    await flush();
    expect(client.view.value.public.seatsById.s1).toMatchObject({
      isDead: false,
      ghostVoteUsed: false,
    });
    await wrapper.find(".life").trigger("click");
    await flush();
    expect(client.view.value.public.seatsById.s1.isDead).toBe(true);
  });

  it("cycles alive, dead and ghost vote used in the public view", async () => {
    const { wrapper, client } = mountSeat(seatedGame(), { isPublic: true });
    const seat = () => client.view.value.public.seatsById.s1;
    await wrapper.find(".shroud").trigger("click");
    await flush();
    expect(seat()).toMatchObject({ isDead: true, ghostVoteUsed: false });
    expect(wrapper.find(".has-vote").exists()).toBe(true);
    await wrapper.find(".shroud").trigger("click");
    await flush();
    expect(seat()).toMatchObject({ isDead: true, ghostVoteUsed: true });
    await wrapper.find(".shroud").trigger("click");
    await flush();
    expect(seat()).toMatchObject({ isDead: false, ghostVoteUsed: false });
  });

  it("uses the ghost vote and drops two votes from their icons", async () => {
    let state = must(seatedGame(), st, {
      type: "setDead",
      seat: "s1",
      isDead: true,
    });
    state = must(state, st, {
      type: "setTwoVotes",
      seat: "s1",
      hasTwoVotes: true,
    });
    const { wrapper, client } = mountSeat(state);
    await wrapper.find(".has-vote").trigger("click");
    await wrapper.find(".player .token-spot > .two-votes").trigger("click");
    await flush();
    expect(client.view.value.public.seatsById.s1).toMatchObject({
      ghostVoteUsed: true,
      hasTwoVotes: false,
    });
  });

  it("empties the seat of its player, keeping the member", async () => {
    const { wrapper, client } = mountSeat(seatedGame());
    expect(client.view.value.public.seatsById.s1.occupant).toBe("p1");
    await wrapper.find('[data-test="seat-name"]').trigger("click");
    await wrapper.find(".menu .empty-seat").trigger("click");
    await flush();
    expect(client.view.value.public.seatsById.s1.occupant).toBeNull();
    expect(client.view.value.members.some((m) => m.id === "p1")).toBe(true);
    // nobody to empty any more
    await wrapper.find('[data-test="seat-name"]').trigger("click");
    expect(wrapper.find(".menu .empty-seat").exists()).toBe(false);
  });

  it("changes alignment, two votes and names", async () => {
    let state = must(seatedGame(), st, {
      type: "assignRole",
      seat: "s1",
      roleId: "washerwoman",
    });
    state = must(state, st, {
      type: "setSetting",
      key: "twoVotesEnabled",
      value: true,
    });
    const { wrapper, client } = mountSeat(state);
    const item = async (cls) => {
      if (!wrapper.find(".menu").exists()) {
        await wrapper.find('[data-test="seat-name"]').trigger("click");
      }
      return wrapper.find(`.menu .${cls}`);
    };
    await (await item("change-alignment")).trigger("click");
    await flush();
    expect(client.view.value.grimoire.roles.s1.alignment).toBe(1);
    expect(wrapper.find(".player").classes()).toContain("alignment-1");

    await (await item("toggle-two-votes")).trigger("click");
    await flush();
    expect(client.view.value.public.seatsById.s1.hasTwoVotes).toBe(true);

    // an occupied seat's pronouns are the player's own (#307)
    expect((await item("change-pronouns")).exists()).toBe(false);
  });

  it("labels an empty seat when renaming it", async () => {
    const { wrapper, client } = mountWithGame(Player, {
      state: seatedGame(),
      props: { seat: "s4" },
    });
    await wrapper.find('[data-test="seat-name"]').trigger("click");
    await wrapper.find(".menu .rename").trigger("click");
    expect(dialogs.queue[0]).toMatchObject({ defaultValue: "Dan" });
    settle("Dana");
    await flush();
    expect(client.view.value.public.seatsById.s4.label).toBe("Dana");
  });

  it("sets an empty seat's pronouns (#307)", async () => {
    const { wrapper, client } = mountWithGame(Player, {
      state: seatedGame(),
      props: { seat: "s4" },
    });
    await wrapper.find('[data-test="seat-name"]').trigger("click");
    await wrapper.find(".menu .change-pronouns").trigger("click");
    expect(dialogs.queue[0]).toMatchObject({ type: "prompt" });
    settle("she/her");
    await flush();
    expect(client.view.value.public.seatsById.s4.pronouns).toBe("she/her");
    expect(wrapper.find(".pronouns").text()).toBe("she/her");
  });

  it("removes a reminder by index", async () => {
    let state = seatedGame();
    for (const text of ["A", "B"]) {
      state = must(state, st, {
        type: "addReminder",
        seat: "s1",
        reminder: { roleId: "custom", text },
      });
    }
    const { wrapper, client } = mountSeat(state);
    const reminders = wrapper.findAll(".reminder:not(.add)");
    expect(reminders.map((r) => r.text())).toEqual(["A", "B"]);
    await reminders[1].trigger("click");
    await flush();
    expect(client.view.value.grimoire.reminders.s1).toEqual([
      { roleId: "custom", text: "A" },
    ]);
  });

  it("overrides a locked vote", async () => {
    let state = must(seatedGame(), st, {
      type: "nominate",
      nominator: "s3",
      nominee: "s4",
    });
    state = must(state, st, { type: "startVote", countdown: false });
    // s1 votes first after the nominee s4: lock it
    state = must(state, { kind: "system" }, { type: "tickVote" });
    state = must(state, { kind: "system" }, { type: "tickVote" });
    const { wrapper, client } = mountSeat(state);
    expect(wrapper.find(".player").classes()).toContain("vote-lock");
    await wrapper.find(".overlay .vote.first-vote").trigger("click");
    await flush();
    expect(client.view.value.ballots.votes.s1).toBe(1);
    expect(wrapper.find(".player").classes()).toContain("vote-yes");
  });

  it("marks the seat on the block", () => {
    const state = must(seatedGame(), st, { type: "markSeat", seat: "s1" });
    const { wrapper } = mountSeat(state);
    expect(wrapper.find(".player").classes()).toContain("marked");
  });

  it("hides the mark from players while the Organ Grinder's rule is on (#356)", () => {
    let state = must(seatedGame(), st, { type: "markSeat", seat: "s1" });
    state = must(state, st, {
      type: "assignRole",
      seat: "s4",
      roleId: "organgrinder",
    });
    const player = mountWithGame(Player, {
      state,
      props: { seat: "s1" },
      me: "p2",
    }).wrapper;
    expect(player.find(".player").classes()).not.toContain("marked");
    const storyteller = mountSeat(state).wrapper;
    expect(storyteller.find(".player").classes()).toContain("marked");
  });
});

describe("RoleModal", () => {
  const mountModal = (props, options = {}) =>
    mountWithGame(RoleModal, {
      state: grimoireGame(),
      props,
      ui: {},
      ...options,
    });

  const open = async (wrapper, ui) => {
    ui.toggleModal("role");
    await wrapper.vm.$nextTick();
  };

  it("assigns a role and alignment to a seat", async () => {
    const { wrapper, client, ui } = mountModal({ seat: "s3" });
    await open(wrapper, ui);
    expect(wrapper.find("h3").text()).toContain("Cara");
    await wrapper.find(".button.alignment").trigger("click"); // Good
    await wrapper.find(".button.alignment").trigger("click"); // Evil
    await wrapper.find(".tokens .token.empath").trigger("click");
    await flush();
    expect(client.view.value.grimoire.roles.s3).toEqual({
      roleId: "empath",
      alignment: 1,
    });
    expect(ui.modals.role).toBe(false);
  });

  it("clears a seat's role with the empty token", async () => {
    const { wrapper, client, ui } = mountModal({ seat: "s1" });
    await open(wrapper, ui);
    const tokens = wrapper.findAll("ul.tokens li");
    await tokens.at(-1).trigger("click");
    await flush();
    expect(client.view.value.grimoire.roles.s1).toBeUndefined();
  });

  it("offers off-script Travellers for seats", async () => {
    const { wrapper, client, ui } = mountModal({ seat: "s3" });
    await open(wrapper, ui);
    const tabs = wrapper.findAll(".button-group .button");
    await tabs.at(-1).trigger("click");
    await wrapper.find(".tokens .token.gangster").trigger("click");
    await flush();
    expect(client.view.value.public.seatsById.s3.travellerRole).toBe(
      "gangster",
    );
  });

  it("sets a bluff, without roles already on seats", async () => {
    const { wrapper, client, ui } = mountModal({ seat: null, bluff: 1 });
    await open(wrapper, ui);
    expect(wrapper.find("h3").text()).toContain("bluffing");
    expect(wrapper.find(".button.alignment").exists()).toBe(false);
    expect(wrapper.find(".tokens .token.imp").exists()).toBe(false);
    expect(wrapper.find(".tokens .token.washerwoman").exists()).toBe(false);
    await wrapper.find(".tokens .token.monk").trigger("click");
    await flush();
    expect(client.view.value.grimoire.bluffs).toEqual(["chef", "monk", null]);
  });

  it("offers in-play characters as bluffs when the Pope is in play", async () => {
    const state = must(grimoireGame(), st, { type: "addNpc", roleId: "pope" });
    const { wrapper, client, ui } = mountModal(
      { seat: null, bluff: 1 },
      { state },
    );
    await open(wrapper, ui);
    expect(wrapper.find(".tokens .token.imp").exists()).toBe(true);
    expect(wrapper.find(".tokens .token.washerwoman").exists()).toBe(true);
    expect(wrapper.findAll('[data-test="role-in-play"]')).toHaveLength(2);
    expect(
      wrapper.find(".tokens .token.monk").element.parentElement.textContent,
    ).not.toContain("in play");
    await wrapper.find(".tokens .token.washerwoman").trigger("click");
    await flush();
    expect(client.view.value.grimoire.bluffs).toEqual([
      "chef",
      "washerwoman",
      null,
    ]);
  });

  it("picks the single search match with Enter", async () => {
    const { wrapper, client, ui } = mountModal({ seat: "s3" });
    await open(wrapper, ui);
    const input = wrapper.find("input.role-search");
    await input.setValue("investig");
    await input.trigger("keyup", { key: "Enter" });
    await flush();
    expect(client.view.value.grimoire.roles.s3.roleId).toBe("investigator");
  });

  it("puts a player's guess in their notebook, not the grimoire", async () => {
    const { wrapper, client, ui } = mountModal({ seat: "s3" }, { me: "p1" });
    await open(wrapper, ui);
    expect(wrapper.find(".button.alignment").exists()).toBe(true);
    expect(wrapper.html()).not.toContain("Other Travellers");
    await wrapper.find(".tokens .token.empath").trigger("click");
    await flush();
    expect(client.view.value.notebook.roles).toEqual({ s3: "empath" });
    expect(client.state.grimoire.roles.s3).toBeUndefined();
  });

  it("saves a player's alignment guess in their notebook", async () => {
    const { wrapper, client, ui } = mountModal({ seat: "s3" }, { me: "p1" });
    await open(wrapper, ui);
    await wrapper.vm.setRole({ id: "empath", team: "townsfolk" }, 2);
    expect(client.view.value.notebook.roles).toEqual({ s3: "empath" });
    expect(client.view.value.notebook.alignments).toEqual({ s3: 2 });
    expect(client.state.grimoire.roles.s3).toBeUndefined();
  });

  it("assigns the role and alignment as one command", async () => {
    const { wrapper, client, ui } = mountModal({ seat: "s3" });
    await open(wrapper, ui);
    const send = vi.spyOn(client, "send");
    await wrapper.vm.setRole({ id: "empath", team: "townsfolk" }, 2);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledWith({
      type: "assignRole",
      seat: "s3",
      roleId: "empath",
      alignment: 2,
    });
  });

  it("saves a player's other characters in their notebook", async () => {
    const { wrapper, client, ui } = mountModal(
      { seat: null, bluff: 0 },
      { me: "p1" },
    );
    await open(wrapper, ui);
    await wrapper.find(".tokens .token.monk").trigger("click");
    await flush();
    expect(client.state.notebooks.p1.bluffs).toEqual(["monk"]);
    // the storyteller's own bluffs are untouched
    expect(client.state.grimoire.bluffs[0]).toBe("chef");
  });
});

describe("ReminderModal", () => {
  const open = async (wrapper, ui) => {
    ui.toggleModal("reminder");
    await wrapper.vm.$nextTick();
  };

  it("offers reminders of characters in play, NPCs and generics", async () => {
    const { wrapper, ui } = mountWithGame(ReminderModal, {
      state: grimoireGame(),
      props: { seat: "s2" },
    });
    expect(wrapper.find("ul.reminders").exists()).toBe(false);
    await open(wrapper, ui);
    const texts = wrapper.findAll("li.reminder").map((li) => li.text());
    expect(texts).toEqual(
      expect.arrayContaining(["Townsfolk", "Wrong", "Good", "Evil"]),
    );
    expect(texts.at(-1)).toBe("Custom Note");
    expect(wrapper.findAll("li.reminder.angel").length).toBeGreaterThan(0);
    expect(wrapper.find("li.reminder.monk").exists()).toBe(false);
  });

  it("adds a reminder to the seat and closes", async () => {
    const { wrapper, client, ui } = mountWithGame(ReminderModal, {
      state: grimoireGame(),
      props: { seat: "s2" },
    });
    await open(wrapper, ui);
    await wrapper.find("li.reminder.washerwoman").trigger("click");
    await flush();
    expect(client.view.value.grimoire.reminders.s2).toEqual([
      { roleId: "washerwoman", text: "Townsfolk" },
    ]);
    expect(ui.modals.reminder).toBe(false);
  });

  it("adds a custom note", async () => {
    const { wrapper, client, ui } = mountWithGame(ReminderModal, {
      state: grimoireGame(),
      props: { seat: "s2" },
    });
    await open(wrapper, ui);
    await wrapper.find("li.reminder.custom").trigger("click");
    settle("Watch out");
    await flush();
    expect(client.view.value.grimoire.reminders.s2).toEqual([
      { roleId: "custom", text: "Watch out" },
    ]);
  });

  it("puts a player's reminders in their notebook", async () => {
    let state = grimoireGame();
    state = must(state, as("p1"), {
      type: "saveNotebook",
      notebook: { roles: { s3: "monk" }, reminders: {}, notes: "" },
    });
    const { wrapper, client, ui } = mountWithGame(ReminderModal, {
      state,
      me: "p1",
      props: { seat: "s3" },
    });
    await open(wrapper, ui);
    expect(wrapper.html()).not.toContain("washerwoman");
    await wrapper.find("li.reminder.monk").trigger("click");
    await flush();
    expect(client.view.value.notebook.reminders.s3).toEqual([
      { roleId: "monk", text: "Safe" },
    ]);
    expect(client.state.grimoire.reminders.s3).toBeUndefined();
  });
});

describe("a player's notebook on the town square", () => {
  it("shows their guesses and removes their own reminders", async () => {
    const state = must(grimoireGame(), as("p1"), {
      type: "saveNotebook",
      notebook: {
        roles: { s3: "monk" },
        reminders: { s3: [{ roleId: "monk", text: "Safe" }] },
        notes: "",
      },
    });
    const { wrapper, client } = mountWithGame(TownSquare, { state, me: "p1" });
    expect(seatEl(wrapper, "s3").find(".token").classes()).toContain("monk");
    const reminder = seatEl(wrapper, "s3").element.parentElement.querySelector(
      ".reminder:not(.add)",
    );
    expect(reminder.textContent).toContain("Safe");
    reminder.click();
    await flush();
    expect(client.view.value.notebook.reminders.s3).toEqual([]);
    // another player sees none of it
    const other = mountWithGame(TownSquare, { state, me: "p3" });
    expect(other.wrapper.html()).not.toContain("monk");
  });

  it("shows a player's own other characters and alignment guesses", () => {
    const state = must(grimoireGame(), as("p1"), {
      type: "saveNotebook",
      notebook: {
        roles: { s3: "monk" },
        reminders: {},
        notes: "",
        alignments: { s3: 2 },
        bluffs: ["empath", "chef"],
      },
    });
    const { wrapper } = mountWithGame(WithPanels, { state, me: "p1" });
    const slots = wrapper.findAll('[data-test="bluff"] .token');
    expect(slots).toHaveLength(3);
    expect(slots[0].classes()).toContain("empath");
    expect(slots[1].classes()).toContain("chef");
    expect(slots[2].classes()).not.toContain("empath");
    expect(seatEl(wrapper, "s3").find(".token").classes()).toContain("monk");
    expect(seatEl(wrapper, "s3").html()).toContain("alignment-2");
  });

  it("doesn't let players override a role the engine shows them", async () => {
    const { wrapper, ui } = mountWithGame(TownSquare, {
      state: grimoireGame(),
      me: "p2",
    });
    // told: the token has no menu
    await seatEl(wrapper, "s2").find(".token").trigger("click");
    expect(tokenMenu(wrapper, "s2").exists()).toBe(false);
    expect(ui.modals.role).toBe(false);
    await chooseCharacter(wrapper, "s3");
    expect(ui.modals.role).toBe(true);
  });
});

// #290: a click on a token opens its menu; the storyteller's click on a
// second token nominates from the first
describe("the token menu (#290)", () => {
  const items = (wrapper, seat) =>
    tokenMenu(wrapper, seat)
      .findAll("button")
      .map((b) => b.attributes("data-test"));
  const clickToken = (wrapper, seat) =>
    seatEl(wrapper, seat).find('[data-test="seat-token"]').trigger("click");

  it("hides the ability tooltip while a token menu is open (#298)", async () => {
    const { wrapper } = mountWithGame(TownSquare, { state: grimoireGame() });
    const ability = (seat) => seatEl(wrapper, seat).find(".token .ability");
    expect(ability("s1").exists()).toBe(true);
    await clickToken(wrapper, "s1");
    expect(tokenMenu(wrapper, "s1").exists()).toBe(true);
    // this token's, and every other token's: none overlaps the menu
    expect(ability("s1").exists()).toBe(false);
    expect(wrapper.findAll(".token .ability")).toHaveLength(0);
    await clickToken(wrapper, "s1");
    expect(tokenMenu(wrapper, "s1").exists()).toBe(false);
    expect(ability("s1").exists()).toBe(true);
  });

  it("offers the storyteller Change Character, Alignment and Nominate Self", async () => {
    const { wrapper } = mountWithGame(TownSquare, { state: grimoireGame() });
    await clickToken(wrapper, "s1");
    expect(items(wrapper, "s1")).toEqual([
      "token-menu-character",
      "token-menu-alignment",
      "token-menu-nominate-self",
      "token-menu-wake",
    ]);
    expect(tokenMenu(wrapper, "s1").text()).toContain("Nominate Self");
    expect(
      seatEl(wrapper, "s1")
        .find('[data-test="seat-token"]')
        .attributes("aria-expanded"),
    ).toBe("true");
    await clickToken(wrapper, "s1");
    expect(tokenMenu(wrapper, "s1").exists()).toBe(false);
    // an empty seat can't nominate itself, and with no character, no
    // alignment to change
    await clickToken(wrapper, "s4");
    expect(items(wrapper, "s4")).toEqual(["token-menu-character"]);
  });

  it("nominates token to token, and closes the menu", async () => {
    const { wrapper, client } = mountWithGame(TownSquare, {
      state: seatedGame(),
    });
    await clickToken(wrapper, "s1");
    await clickToken(wrapper, "s2");
    await flush();
    expect(client.view.value.public.nomination).toMatchObject({
      nominator: "s1",
      nominee: "s2",
    });
    expect(wrapper.find('[data-test="token-menu"]').exists()).toBe(false);
    // with a nomination open, tokens just switch menus
    await clickToken(wrapper, "s3");
    expect(items(wrapper, "s3")).toEqual([
      "token-menu-character",
      "token-menu-wake",
    ]);
    await clickToken(wrapper, "s4");
    await flush();
    expect(tokenMenu(wrapper, "s3").exists()).toBe(false);
    expect(tokenMenu(wrapper, "s4").exists()).toBe(true);
    expect(client.view.value.public.nomination).toMatchObject({
      nominator: "s1",
      nominee: "s2",
    });
  });

  it("nominates a seat by itself with Nominate Self", async () => {
    const { wrapper, client } = mountWithGame(TownSquare, {
      state: seatedGame(),
    });
    await clickToken(wrapper, "s2");
    await tokenMenu(wrapper, "s2")
      .find('[data-test="token-menu-nominate-self"]')
      .trigger("click");
    await flush();
    expect(client.view.value.public.nomination).toMatchObject({
      nominator: "s2",
      nominee: "s2",
    });
    expect(wrapper.find('[data-test="token-menu"]').exists()).toBe(false);
  });

  // #352: the Psychopath's token starts a roshambo; the opponent is picked
  // from the other seats
  it("starts a roshambo from the Psychopath's token, then the opponent's seat", async () => {
    const state = must(seatedGame(), st, {
      type: "assignRole",
      seat: "s2",
      roleId: "psychopath",
    });
    const { wrapper, client } = mountWithGame(TownSquare, { state });
    // only the Psychopath's token offers it
    await clickToken(wrapper, "s1");
    expect(items(wrapper, "s1")).not.toContain("token-menu-roshambo");
    await clickToken(wrapper, "s1");
    await clickToken(wrapper, "s2");
    expect(items(wrapper, "s2")).toContain("token-menu-roshambo");
    await tokenMenu(wrapper, "s2")
      .find('[data-test="token-menu-roshambo"]')
      .trigger("click");
    expect(wrapper.find('[data-test="token-menu"]').exists()).toBe(false);
    // the other players' seats can be picked; the empty seat can't
    const li = (seat) => seatEl(wrapper, seat).element.parentElement;
    expect(li("s2").classList.contains("from")).toBe(true);
    expect(li("s3").classList.contains("can-roshambo")).toBe(true);
    expect(li("s4").classList.contains("can-roshambo")).toBe(false);
    await seatEl(wrapper, "s3")
      .find('[data-test="seat-roshambo"]')
      .trigger("click");
    await flush();
    expect(client.view.value.public.roshambo).toMatchObject({
      a: "s2",
      b: "s3",
      players: { a: "p2", b: "p3" },
    });
    expect(li("s2").classList.contains("from")).toBe(false);
  });

  it("offers no roshambo at night, or to players", async () => {
    const state = must(seatedGame(), st, {
      type: "assignRole",
      seat: "s2",
      roleId: "psychopath",
    });
    const night = must(state, st, { type: "setPhase", time: "night" });
    const { wrapper } = mountWithGame(TownSquare, { state: night });
    await clickToken(wrapper, "s2");
    expect(items(wrapper, "s2")).not.toContain("token-menu-roshambo");
  });

  it("changes alignment as the seat menu does", async () => {
    const { wrapper, client } = mountWithGame(TownSquare, {
      state: grimoireGame(),
    });
    await clickToken(wrapper, "s2");
    await tokenMenu(wrapper, "s2")
      .find('[data-test="token-menu-alignment"]')
      .trigger("click");
    await flush();
    expect(client.view.value.grimoire.roles.s2.alignment).toBe(1);
  });

  it("switches tokens at night instead of nominating", async () => {
    const state = must(seatedGame(), st, { type: "setPhase", time: "night" });
    const { wrapper, client } = mountWithGame(TownSquare, { state });
    await clickToken(wrapper, "s1");
    expect(items(wrapper, "s1")).toEqual([
      "token-menu-character",
      "token-menu-wake",
    ]);
    await clickToken(wrapper, "s2");
    await flush();
    expect(client.view.value.public.nomination).toBeNull();
    expect(tokenMenu(wrapper, "s2").exists()).toBe(true);
  });

  it("closes on the same token, Escape, or a click elsewhere", async () => {
    const { wrapper } = mountWithGame(TownSquare, { state: seatedGame() });
    await clickToken(wrapper, "s1");
    await clickToken(wrapper, "s1");
    expect(tokenMenu(wrapper, "s1").exists()).toBe(false);

    await clickToken(wrapper, "s1");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await wrapper.vm.$nextTick();
    expect(tokenMenu(wrapper, "s1").exists()).toBe(false);

    await clickToken(wrapper, "s1");
    document.body.click();
    await wrapper.vm.$nextTick();
    expect(tokenMenu(wrapper, "s1").exists()).toBe(false);
  });

  it("never stays open beside a seat menu", async () => {
    const { wrapper } = mountWithGame(TownSquare, { state: seatedGame() });
    await openMenu(wrapper, "s2");
    await clickToken(wrapper, "s1");
    expect(seatEl(wrapper, "s2").find(".menu").exists()).toBe(false);
    expect(tokenMenu(wrapper, "s1").exists()).toBe(true);
    await openMenu(wrapper, "s3");
    await flush();
    expect(tokenMenu(wrapper, "s1").exists()).toBe(false);
  });

  it("stays shut in the town square view and while choosing seats", async () => {
    const { wrapper, ui } = mountWithGame(TownSquare, { state: seatedGame() });
    await clickToken(wrapper, "s1");
    ui.toggleGrimoire(true);
    await wrapper.vm.$nextTick();
    expect(tokenMenu(wrapper, "s1").exists()).toBe(false);
    await clickToken(wrapper, "s1");
    expect(tokenMenu(wrapper, "s1").exists()).toBe(false);
    ui.toggleGrimoire(false);
    await wrapper.vm.$nextTick();

    await (await menuItem(wrapper, "s1", "swap-player")).trigger("click");
    await clickToken(wrapper, "s2");
    expect(tokenMenu(wrapper, "s2").exists()).toBe(false);
    expect(wrapper.findAll("li.from")).toHaveLength(1);
  });

  it("offers a player no nominations: tokens only switch menus", async () => {
    const state = must(grimoireGame(), as("p1"), {
      type: "saveNotebook",
      notebook: { roles: { s3: "monk" }, reminders: {}, notes: "" },
    });
    const { wrapper, client } = mountWithGame(TownSquare, { state, me: "p1" });
    await clickToken(wrapper, "s3");
    expect(items(wrapper, "s3")).toEqual([
      "token-menu-character",
      "token-menu-alignment",
    ]);
    const before = client.view.value;
    await clickToken(wrapper, "s4");
    await flush();
    expect(tokenMenu(wrapper, "s3").exists()).toBe(false);
    expect(items(wrapper, "s4")).toEqual(["token-menu-character"]);
    expect(client.view.value.public.nomination).toBeNull();
    expect(client.view.value).toBe(before);
    expect(
      wrapper.find('[data-test="token-menu-nominate-self"]').exists(),
    ).toBe(false);
  });
});

// Keyboard access (#247) in the role and reminder modals.
describe("keyboard access in the role and reminder modals (#247)", () => {
  const mountRole = async () => {
    const mounted = mountWithGame(RoleModal, {
      state: grimoireGame(),
      props: { seat: "s3" },
    });
    mounted.ui.toggleModal("role");
    await mounted.wrapper.vm.$nextTick();
    return mounted;
  };

  it("picks a character with Enter", async () => {
    const { wrapper, client, ui } = await mountRole();
    const options = wrapper.findAll('[data-test="role-option"]');
    expect(options.every((o) => o.attributes("role") === "button")).toBe(true);
    expect(options.every((o) => o.attributes("aria-label"))).toBe(true);
    const empath = wrapper.find(
      '[data-test="role-option"][aria-label="Empath"]',
    );
    await empath.trigger("keydown", { key: "Enter" });
    await flush();
    expect(client.view.value.grimoire.roles.s3.roleId).toBe("empath");
    expect(ui.modals.role).toBe(false);
  });

  it("uses a real button for the alignment toggle", async () => {
    const { wrapper } = await mountRole();
    const button = wrapper.find('[data-test="role-alignment"]');
    expect(button.element.tagName).toBe("BUTTON");
    await button.trigger("click");
    expect(button.attributes("aria-label")).toBe("Alignment: Good");
  });

  it("closes with Escape typed in the search field", async () => {
    const { wrapper, ui } = await mountRole();
    const search = wrapper.find('[data-test="role-search"]');
    await search.setValue("emp");
    expect(ui.modals.role).toBe(true);
    await search.trigger("keyup", { key: "Escape" });
    expect(ui.modals.role).toBe(false);
  });

  it("adds a reminder with Space, and closes with Escape in the search", async () => {
    const { wrapper, client, ui } = mountWithGame(ReminderModal, {
      state: grimoireGame(),
      props: { seat: "s2" },
    });
    ui.toggleModal("reminder");
    await wrapper.vm.$nextTick();
    const option = wrapper.find('[data-test="reminder-option"].washerwoman');
    expect(option.attributes("role")).toBe("button");
    expect(option.attributes("aria-label")).toBe("Townsfolk");
    await option.trigger("keyup", { key: " " });
    await flush();
    expect(client.view.value.grimoire.reminders.s2).toEqual([
      { roleId: "washerwoman", text: "Townsfolk" },
    ]);
    expect(ui.modals.reminder).toBe(false);

    ui.toggleModal("reminder");
    await wrapper.vm.$nextTick();
    await wrapper
      .find('[data-test="reminder-search"]')
      .trigger("keyup", { key: "Escape" });
    expect(ui.modals.reminder).toBe(false);
  });
});
