import { describe, it, expect } from "vitest";
import TownSquare from "@/components/TownSquare.vue";
import Player from "@/components/Player.vue";
import StorytellerNotices from "@/components/StorytellerNotices.vue";
import { state as dialogs } from "@/utils/dialog";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

// The Banshee (#351): the storyteller says the Demon killed it from the
// Banshee's token menu (announced by default); everyone then sees a badge
// on the seat and a notice.

const flush = () => new Promise((r) => setTimeout(r));
const st = as("st");

/** seatedGame() with s2's character the Banshee. */
const bansheeGame = () =>
  must(seatedGame(), st, { type: "assignRole", seat: "s2", roleId: "banshee" });
const killed = (announce = true) =>
  must(bansheeGame(), st, {
    type: "setBansheeKilled",
    seat: "s2",
    killed: true,
    announce,
  });

const seatEl = (wrapper, seat) =>
  wrapper
    .findAllComponents(Player)
    .find((p) => p.props("seat") === seat)
    .find(".player");
const clickToken = (wrapper, seat) =>
  seatEl(wrapper, seat).find('[data-test="seat-token"]').trigger("click");
const items = (wrapper, seat) =>
  seatEl(wrapper, seat)
    .findAll('[data-test="token-menu"] button')
    .map((b) => b.attributes("data-test"));
const badge = (wrapper, seat) =>
  seatEl(wrapper, seat).find('[data-test="seat-banshee"]').exists();

describe("the Banshee's token menu (#351)", () => {
  it("is offered on the Banshee's seat only", async () => {
    const { wrapper } = mountWithGame(TownSquare, { state: bansheeGame() });
    await clickToken(wrapper, "s1");
    expect(items(wrapper, "s1")).not.toContain("token-menu-banshee");
    await clickToken(wrapper, "s1"); // closes it
    await clickToken(wrapper, "s2");
    expect(items(wrapper, "s2")).toContain("token-menu-banshee");
  });

  it("kills the Banshee by the Demon, announced by default, and undoes it", async () => {
    const { wrapper, client } = mountWithGame(TownSquare, {
      state: bansheeGame(),
    });
    await clickToken(wrapper, "s2");
    const announce = seatEl(wrapper, "s2").find(
      '[data-test="token-menu-banshee-announce"]',
    );
    expect(announce.element.checked).toBe(true);
    await seatEl(wrapper, "s2")
      .find('[data-test="token-menu-banshee"]')
      .trigger("click");
    await flush();
    const pub = () => client.view.value.public;
    expect(pub().bansheeKilled).toEqual(["s2"]);
    expect(pub().bansheeAnnounced).not.toBeNull();
    expect(pub().seatsById.s2.isDead).toBe(true);
    expect(pub().settings.twoVotesEnabled).toBe(true);
    expect(wrapper.find('[data-test="token-menu"]').exists()).toBe(false);
    expect(badge(wrapper, "s2")).toBe(true);
    expect(seatEl(wrapper, "s2").classes()).toContain("two-votes");

    await clickToken(wrapper, "s2");
    const undo = seatEl(wrapper, "s2").find(
      '[data-test="token-menu-banshee-undo"]',
    );
    expect(undo.text()).toBe("Undo Banshee killed by the Demon");
    await undo.trigger("click");
    await flush();
    expect(pub().bansheeKilled).toEqual([]);
    expect(pub().bansheeAnnounced).toBeNull();
    expect(badge(wrapper, "s2")).toBe(false);
  });

  it("can leave the announcement out", async () => {
    const { wrapper, client } = mountWithGame(TownSquare, {
      state: bansheeGame(),
    });
    await clickToken(wrapper, "s2");
    await seatEl(wrapper, "s2")
      .find('[data-test="token-menu-banshee-announce"]')
      .setValue(false);
    await seatEl(wrapper, "s2")
      .find('[data-test="token-menu-banshee"]')
      .trigger("click");
    await flush();
    expect(client.view.value.public.bansheeKilled).toEqual(["s2"]);
    expect(client.view.value.public.bansheeAnnounced).toBeNull();
  });

  it("isn't offered to players, nor shown before it's used", async () => {
    const { wrapper } = mountWithGame(TownSquare, {
      state: bansheeGame(),
      me: "p1",
    });
    await clickToken(wrapper, "s2");
    expect(items(wrapper, "s2")).not.toContain("token-menu-banshee");
    expect(badge(wrapper, "s2")).toBe(false);
  });
});

describe("a Banshee killed by the Demon (#351)", () => {
  it.each(["st", "p1", "p2", "spec"])("shows its badge to %s", (me) => {
    const { wrapper } = mountWithGame(TownSquare, { state: killed(), me });
    expect(["s1", "s2", "s3", "s4"].map((s) => badge(wrapper, s))).toEqual([
      false,
      true,
      false,
      false,
    ]);
  });

  it("keeps its vote token: clicking it doesn't spend it", async () => {
    const { wrapper, client } = mountWithGame(TownSquare, { state: killed() });
    const token = seatEl(wrapper, "s2").find('[data-test="seat-ghost-vote"]');
    expect(token.exists()).toBe(true);
    expect(token.attributes("role")).toBeUndefined();
    await token.trigger("click");
    await flush();
    expect(client.view.value.public.seatsById.s2.ghostVoteUsed).toBe(false);
    expect(dialogs.toasts).toEqual([]);
  });

  it("toasts the announcement to whoever is watching", async () => {
    const { client } = mountWithGame(StorytellerNotices, {
      state: bansheeGame(),
    });
    await client.send({
      type: "setBansheeKilled",
      seat: "s2",
      killed: true,
      announce: false,
    });
    await flush();
    expect(dialogs.toasts).toEqual([]);
    await client.send({
      type: "setBansheeKilled",
      seat: "s2",
      killed: true,
      announce: true,
    });
    await flush();
    expect(dialogs.toasts.map((t) => t.message)).toContain(
      "The Banshee has been killed by the Demon",
    );
  });
});
