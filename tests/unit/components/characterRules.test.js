import { describe, expect, it } from "vitest";
import TownSquare from "@/components/TownSquare.vue";
import Player from "@/components/Player.vue";
import PlacesPanel from "@/components/PlacesPanel.vue";
import ConversationNotices from "@/components/ConversationNotices.vue";
import { state as dialogs } from "@/utils/dialog";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

// Character rules (#349): the Matron's token switches players' private chats.

const flush = () => new Promise((r) => setTimeout(r));
const st = as("st");

/** seatedGame() with the Matron on the empty seat s4. */
const withMatron = (state = seatedGame()) =>
  must(state, st, { type: "assignRole", seat: "s4", roleId: "matron" });

const seatEl = (wrapper, seat) =>
  wrapper
    .findAllComponents(Player)
    .find((p) => p.props("seat") === seat)
    .find(".player");

const openTokenMenu = (wrapper, seat) =>
  seatEl(wrapper, seat).find('[data-test="seat-token"]').trigger("click");

const ruleSwitch = (wrapper, seat) =>
  seatEl(wrapper, seat).find('[data-test="token-menu-character-rule"]');

describe("the Matron's switch on her token (#349)", () => {
  it("blocks and allows private chats, from the token menu", async () => {
    const { wrapper, client } = mountWithGame(TownSquare, {
      state: withMatron(),
    });
    await openTokenMenu(wrapper, "s4");
    const button = ruleSwitch(wrapper, "s4");
    expect(button.text()).toBe("Allow private chats");
    expect(button.attributes("data-on")).toBe("true");
    await button.trigger("click");
    await flush();
    expect(client.view.value.public.characterRules).toEqual({ matron: false });
    expect(ruleSwitch(wrapper, "s4").text()).toBe("Block private chats");
    await ruleSwitch(wrapper, "s4").trigger("click");
    await flush();
    expect(client.view.value.public.characterRules).toEqual({ matron: true });
  });

  it("isn't on any other token, nor offered to players", async () => {
    const { wrapper } = mountWithGame(TownSquare, { state: withMatron() });
    await openTokenMenu(wrapper, "s1");
    expect(ruleSwitch(wrapper, "s1").exists()).toBe(false);
    const player = mountWithGame(TownSquare, {
      state: withMatron(),
      me: "p1",
    }).wrapper;
    await openTokenMenu(player, "s4");
    expect(ruleSwitch(player, "s4").exists()).toBe(false);
  });
});

describe("players under the Matron's rule (#349)", () => {
  it("see a notice in the chats panel that doesn't name her", () => {
    const { wrapper } = mountWithGame(PlacesPanel, {
      state: withMatron(),
      me: "p1",
    });
    const notice = wrapper.find('[data-test="character-rule-notice"]');
    expect(notice.text()).toContain("Private chats between players are off");
    expect(notice.text()).not.toMatch(/matron/i);
    // the storyteller doesn't need telling
    const storyteller = mountWithGame(PlacesPanel, { state: withMatron() });
    expect(
      storyteller.wrapper.find('[data-test="character-rule-notice"]').exists(),
    ).toBe(false);
  });

  it("are told when it turns on and off", async () => {
    const { client } = mountWithGame(ConversationNotices, {
      state: seatedGame(),
      me: "p1",
    });
    client.act(st, { type: "assignRole", seat: "s4", roleId: "matron" });
    await flush();
    const messages = () => dialogs.toasts.map((t) => t.message).join("\n");
    expect(messages()).toContain("Private chats between players are off");
    client.act(st, { type: "setCharacterRule", rule: "matron", on: false });
    await flush();
    expect(messages()).toContain(
      "Private chats between players are allowed again",
    );
  });
});

describe("the Voudon's switch on its token (#350)", () => {
  const withVoudon = () =>
    must(seatedGame(), st, {
      type: "assignRole",
      seat: "s4",
      roleId: "voudon",
    });

  it("turns Voudon voting off and on from the token menu, and is off once it's dead", async () => {
    const { wrapper, client } = mountWithGame(TownSquare, {
      state: withVoudon(),
    });
    await openTokenMenu(wrapper, "s4");
    expect(ruleSwitch(wrapper, "s4").text()).toBe("Turn off Voudon voting");
    await ruleSwitch(wrapper, "s4").trigger("click");
    await flush();
    expect(client.view.value.public.characterRules).toEqual({ voudon: false });
    expect(ruleSwitch(wrapper, "s4").text()).toBe("Turn on Voudon voting");
    // dead, the switch is still there, and off
    client.act(st, { type: "setCharacterRule", rule: "voudon", on: true });
    client.act(st, { type: "setDead", seat: "s4", isDead: true });
    await flush();
    expect(client.view.value.public.characterRules).toEqual({ voudon: false });
    expect(ruleSwitch(wrapper, "s4").text()).toBe("Turn on Voudon voting");
  });

  it("keeps its notice out of the chats panel, and toasts players", async () => {
    const { wrapper } = mountWithGame(PlacesPanel, {
      state: withVoudon(),
      me: "p1",
    });
    expect(wrapper.find('[data-test="character-rule-notice"]').exists()).toBe(
      false,
    );
    const { client } = mountWithGame(ConversationNotices, {
      state: seatedGame(),
      me: "p1",
    });
    client.act(st, { type: "assignRole", seat: "s4", roleId: "voudon" });
    await flush();
    const messages = () => dialogs.toasts.map((t) => t.message).join("\n");
    expect(messages()).toContain(
      "Voudon voting: only the dead and the Voudon vote",
    );
  });
});
