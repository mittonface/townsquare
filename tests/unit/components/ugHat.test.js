import { describe, it, expect } from "vitest";
import { h, nextTick } from "vue";
import TownSquare from "@/components/TownSquare.vue";
import NpcsPanel from "@/components/layout/NpcsPanel.vue";
import Player from "@/components/Player.vue";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

// The God of Ug's Ug hat (#359): a public badge on the wearer's seat, given
// from the God of Ug's token (then a seat's) or from a seat's token menu.

const flush = () => new Promise((r) => setTimeout(r));
const st = as("st");

/** seatedGame() (p1..p3 in s1..s3, empty s4) with the God of Ug in play. */
const ugGame = (wearer = null) => {
  let s = must(seatedGame(), st, { type: "addNpc", roleId: "godofug" });
  if (wearer) s = must(s, st, { type: "setUgHat", seat: wearer });
  return s;
};

const WithPanel = {
  render: () => h("div", [h(TownSquare), h(NpcsPanel)]),
};

const seatEl = (wrapper, seat) =>
  wrapper
    .findAllComponents(Player)
    .find((p) => p.props("seat") === seat)
    .find(".player");
const hatOn = (wrapper, seat) =>
  seatEl(wrapper, seat).find('[data-test="seat-ug-hat"]').exists();
const clickToken = (wrapper, seat) =>
  seatEl(wrapper, seat).find('[data-test="seat-token"]').trigger("click");
const npcToken = (wrapper, roleId) =>
  wrapper.find(
    `[data-test="npc"][data-role="${roleId}"] [data-test="npc-token"]`,
  );

describe("the Ug hat badge (#359)", () => {
  it.each(["st", "p1", "p2", "spec"])("shows the wearer to %s", (me) => {
    const { wrapper } = mountWithGame(TownSquare, { state: ugGame("s2"), me });
    expect(["s1", "s2", "s3", "s4"].map((s) => hatOn(wrapper, s))).toEqual([
      false,
      true,
      false,
      false,
    ]);
  });

  it("shows in the town square view too", () => {
    const { wrapper } = mountWithGame(TownSquare, {
      state: ugGame("s1"),
      ui: { isPublic: true },
    });
    expect(hatOn(wrapper, "s1")).toBe(true);
  });

  it("marks the wearer's seat as voting twice", () => {
    const { wrapper } = mountWithGame(TownSquare, { state: ugGame("s1") });
    expect(seatEl(wrapper, "s1").classes()).toContain("two-votes");
    expect(seatEl(wrapper, "s2").classes()).not.toContain("two-votes");
  });
});

describe("the seat token menu's Ug hat (#359)", () => {
  const items = (wrapper, seat) =>
    seatEl(wrapper, seat)
      .findAll('[data-test="token-menu"] button')
      .map((b) => b.attributes("data-test"));

  it("is offered only with the God of Ug in play", async () => {
    const { wrapper } = mountWithGame(TownSquare, { state: seatedGame() });
    await clickToken(wrapper, "s1");
    expect(items(wrapper, "s1")).not.toContain("token-menu-ug-hat");
  });

  it("gives the hat, passes it, and takes it off", async () => {
    const { wrapper, client } = mountWithGame(TownSquare, {
      state: ugGame(),
    });
    const ugItem = () =>
      seatEl(wrapper, "s1").find('[data-test="token-menu-ug-hat"]');
    await clickToken(wrapper, "s1");
    expect(ugItem().text()).toBe("Give the Ug hat");
    await ugItem().trigger("click");
    await flush();
    expect(client.view.value.public.ugHat).toBe("s1");
    expect(client.view.value.public.settings.twoVotesEnabled).toBe(true);
    expect(wrapper.find('[data-test="token-menu"]').exists()).toBe(false);

    await clickToken(wrapper, "s3");
    await seatEl(wrapper, "s3")
      .find('[data-test="token-menu-ug-hat"]')
      .trigger("click");
    await flush();
    expect(client.view.value.public.ugHat).toBe("s3");

    await clickToken(wrapper, "s3");
    const off = seatEl(wrapper, "s3").find('[data-test="token-menu-ug-hat"]');
    expect(off.text()).toBe("Take off the Ug hat");
    await off.trigger("click");
    await flush();
    expect(client.view.value.public.ugHat).toBeNull();
  });

  it("isn't offered to players", async () => {
    const { wrapper } = mountWithGame(TownSquare, {
      state: ugGame(),
      me: "p1",
    });
    await clickToken(wrapper, "s2");
    expect(items(wrapper, "s2")).not.toContain("token-menu-ug-hat");
  });
});

describe("the God of Ug's token menu (#359)", () => {
  it("gives the hat to the next seat clicked", async () => {
    const { wrapper, client, ui } = mountWithGame(WithPanel, {
      state: ugGame(),
    });
    await npcToken(wrapper, "godofug").trigger("click");
    const menu = wrapper.find('[data-test="npc-menu"]');
    expect(
      menu.findAll("button").map((b) => b.attributes("data-test")),
    ).toEqual(["npc-menu-ug-hat", "npc-menu-remove"]);
    await menu.find('[data-test="npc-menu-ug-hat"]').trigger("click");
    expect(ui.seatPick).toMatchObject({ action: "ugHat" });
    expect(wrapper.find('[data-test="seat-pick"]').text()).toContain("Ug hat");
    await clickToken(wrapper, "s2");
    await flush();
    expect(client.view.value.public.ugHat).toBe("s2");
    expect(ui.seatPick).toBeNull();
    // and no token menu opened by that click
    expect(wrapper.find('[data-test="token-menu"]').exists()).toBe(false);
  });

  it("passes it and takes it off", async () => {
    const { wrapper, client } = mountWithGame(WithPanel, {
      state: ugGame("s1"),
    });
    await npcToken(wrapper, "godofug").trigger("click");
    const give = wrapper.find('[data-test="npc-menu-ug-hat"]');
    expect(give.text()).toBe("Pass Ug hat");
    await give.trigger("click");
    await clickToken(wrapper, "s3");
    await flush();
    expect(client.view.value.public.ugHat).toBe("s3");

    await npcToken(wrapper, "godofug").trigger("click");
    await wrapper.find('[data-test="npc-menu-remove-ug-hat"]').trigger("click");
    await flush();
    expect(client.view.value.public.ugHat).toBeNull();
  });

  it("cancels choosing a seat", async () => {
    const { wrapper, client, ui } = mountWithGame(WithPanel, {
      state: ugGame(),
    });
    await npcToken(wrapper, "godofug").trigger("click");
    await wrapper.find('[data-test="npc-menu-ug-hat"]').trigger("click");
    await wrapper.find('[data-test="seat-pick-cancel"]').trigger("click");
    expect(ui.seatPick).toBeNull();
    await nextTick();
    expect(wrapper.find('[data-test="seat-pick"]').exists()).toBe(false);
    await clickToken(wrapper, "s2");
    await flush();
    expect(client.view.value.public.ugHat).toBeNull();
    // the click opened the seat's token menu as usual
    expect(wrapper.find('[data-test="token-menu"]').exists()).toBe(true);
  });

  it("removes the God of Ug, and the hat with it", async () => {
    const { wrapper, client } = mountWithGame(WithPanel, {
      state: ugGame("s1"),
    });
    await npcToken(wrapper, "godofug").trigger("click");
    await wrapper.find('[data-test="npc-menu-remove"]').trigger("click");
    await flush();
    expect(client.view.value.public.npcs).toEqual([]);
    expect(client.view.value.public.ugHat).toBeNull();
    expect(hatOn(wrapper, "s1")).toBe(false);
  });

  it("does nothing for a player", async () => {
    const { wrapper } = mountWithGame(NpcsPanel, { state: ugGame(), me: "p1" });
    await npcToken(wrapper, "godofug").trigger("click");
    expect(wrapper.find('[data-test="npc-menu"]').exists()).toBe(false);
  });
});
