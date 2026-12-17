import { describe, expect, it, vi } from "vitest";
import PlacesPanel from "@/components/PlacesPanel.vue";
import SidePanel from "@/components/SidePanel.vue";
import Player from "@/components/Player.vue";
import VoiceControls from "@/components/VoiceControls.vue";
import { state as dialogs } from "@/utils/dialog";
import { endedAtNightfall, places } from "@/game/conversations.ts";
import { view } from "../../../engine/index.ts";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

// seatedGame(): storyteller "st", players p1 Alice (s1), p2 Bob, p3 Cara,
// spectator "spec"; ids start at 5, so the first chat is c5.

const flush = () => new Promise((r) => setTimeout(r));

const run = (state, ...steps) =>
  steps.reduce((s, [who, command]) => must(s, as(who), command), state);

/** p1 (Alice) and p2 (Bob) in c5. */
const aliceAndBob = () =>
  run(
    seatedGame(),
    ["p1", { type: "startConversation", with: ["p2"] }],
    ["p2", { type: "respondToInvite", invite: "i6", accept: true }],
  );

const texts = (wrapper, selector) =>
  wrapper.findAll(selector).map((w) => w.text().replace(/\s+/g, " ").trim());

const click = async (wrapper, selector) => {
  await wrapper.find(selector).trigger("click");
  await flush();
};

describe("PlacesPanel", () => {
  it("lists each chat with its members, highlighting yours and your name", () => {
    const { wrapper } = mountWithGame(PlacesPanel, {
      state: aliceAndBob(),
      me: "p1",
    });
    expect(wrapper.find('[data-test="place-here"]').text()).toBe(
      "You're in Private chat 1",
    );
    const chat = wrapper.find('[data-test="place-chat"]');
    expect(chat.find(".names").text()).toBe("Alice, Bob");
    expect(chat.find(".me").text()).toBe("Alice");
    expect(chat.classes()).toContain("mine");
    expect(chat.attributes("aria-current")).toBe("location");
    // in a chat: the leave icon by the header
    expect(wrapper.find('[data-test="chat-leave"]').exists()).toBe(true);
  });

  it("lists the five public rooms with who is in them; a click moves you there", async () => {
    const state = run(seatedGame(), [
      "p2",
      { type: "enterRoom", room: "tower" },
    ]);
    const { wrapper, client } = mountWithGame(PlacesPanel, { state, me: "p1" });
    expect(wrapper.find('[data-test="place-here"]').text()).toBe(
      "You're in the town square",
    );
    expect(wrapper.find('[data-test="chat-leave"]').exists()).toBe(false);
    expect(texts(wrapper, '[data-test="place-room"] .room-name')).toEqual([
      "Potion Shop",
      "Tower",
      "Cathedral",
      "Campfire",
      "Riverside",
    ]);
    const tower = wrapper.find('[data-place="tower"]');
    expect(tower.find(".occupants").text()).toBe("Bob");
    await click(tower, '[data-test="room-enter"]');
    expect(client.view.value.roomOccupants).toEqual({
      p1: "tower",
      p2: "tower",
    });
    expect(wrapper.find('[data-place="tower"] .occupants').text()).toBe(
      "Alice, Bob",
    );
    expect(wrapper.find('[data-place="tower"]').classes()).toContain("mine");
    expect(wrapper.find('[data-test="place-here"]').text()).toBe(
      "You're in the Tower",
    );
    // and back to the town square from the header
    await click(wrapper, '[data-test="chat-leave"]');
    expect(client.view.value.roomOccupants).toEqual({ p2: "tower" });
  });

  it("shows everyone the storytellers and players in a room, never a spectator", () => {
    const state = run(
      seatedGame(),
      ["p2", { type: "enterRoom", room: "tower" }],
      ["spec", { type: "enterRoom", room: "tower" }],
      ["st", { type: "enterRoom", room: "tower" }],
    );
    const player = mountWithGame(PlacesPanel, { state, me: "p1" }).wrapper;
    expect(player.find('[data-place="tower"] .occupants').text()).toBe(
      "Bob, Storyteller",
    );
    const st = mountWithGame(PlacesPanel, { state, me: "st" }).wrapper;
    expect(st.find('[data-place="tower"] .occupants').text()).toContain(
      "Storyteller",
    );
    expect(
      texts(st, '[data-place="tower"] [data-test="place-spectator"]'),
    ).toEqual(["Spectator"]);
  });

  it("closes the rooms at night", () => {
    const state = run(seatedGame(), [
      "st",
      { type: "setPhase", time: "night" },
    ]);
    const { wrapper } = mountWithGame(PlacesPanel, { state, me: "p1" });
    expect(wrapper.text()).toContain("closed at night");
    for (const button of wrapper.findAll('[data-test="room-enter"]')) {
      expect(button.attributes("disabled")).toBeDefined();
    }
  });

  it("starts a chat with the people picked, who accept from their invite", async () => {
    const { wrapper, client, ui } = mountWithGame(PlacesPanel, {
      state: seatedGame(),
      me: "p1",
    });
    await click(wrapper, '[data-test="chat-start"]');
    expect(ui.chatPicker).toEqual({ conversation: null, selected: [] });
    // candidates in seat order, then storytellers; never spectators
    expect(texts(wrapper, '[data-test="chat-picker"] label')).toEqual([
      "Bob",
      "Cara",
      "Storyteller (storyteller)",
    ]);
    await wrapper.find('[data-test="pick-Bob"] input').setValue(true);
    await click(wrapper, '[data-test="chat-picker-confirm"]');
    expect(client.view.value.conversations.byId.c5.members).toEqual(["p1"]);
    expect(client.view.value.conversations.invites).toMatchObject([
      { from: "p1", to: "p2" },
    ]);
    expect(ui.chatPicker).toBeNull();
    expect(wrapper.find('[data-test="place-chat"]').text()).toContain(
      "Bob (invited)",
    );
  });

  it("shows an invite with accept and decline", async () => {
    const state = run(seatedGame(), [
      "p1",
      { type: "startConversation", with: ["p2"] },
    ]);
    const { wrapper, client } = mountWithGame(PlacesPanel, { state, me: "p2" });
    expect(texts(wrapper, '[data-test="chat-invite"] p')).toEqual([
      "Alice invites you to a private chat.",
    ]);
    await click(wrapper, '[data-test="chat-invite-accept"]');
    expect(client.view.value.conversations.byId.c5.members).toEqual([
      "p1",
      "p2",
    ]);
    expect(wrapper.find('[data-test="chat-invite"]').exists()).toBe(false);
  });

  it("declining ends a chat nobody else was invited to", async () => {
    const state = run(seatedGame(), [
      "p1",
      { type: "startConversation", with: ["p2"] },
    ]);
    const { wrapper, client } = mountWithGame(PlacesPanel, { state, me: "p2" });
    await click(wrapper, '[data-test="chat-invite-decline"]');
    expect(client.view.value.conversations.byId).toEqual({});
  });

  it("a player asks to join; any member lets them in", async () => {
    const asking = mountWithGame(PlacesPanel, {
      state: aliceAndBob(),
      me: "p3",
    });
    await click(asking.wrapper, '[data-test="chat-request"]');
    expect(asking.wrapper.find('[data-test="chat-requested"]').exists()).toBe(
      true,
    );
    // Bob didn't start the chat, and still decides
    const bob = mountWithGame(PlacesPanel, {
      state: asking.client.state,
      me: "p2",
    });
    expect(texts(bob.wrapper, '[data-test="join-request"] p')).toEqual([
      "Cara asks to join your chat.",
    ]);
    await click(bob.wrapper, '[data-test="join-request-approve"]');
    expect(bob.client.view.value.conversations.byId.c5.members).toEqual([
      "p1",
      "p2",
      "p3",
    ]);
  });

  it("a member invites more people", async () => {
    const { wrapper, client } = mountWithGame(PlacesPanel, {
      state: aliceAndBob(),
      me: "p2",
    });
    await click(wrapper, '[data-test="chat-invite-more"]');
    expect(texts(wrapper, '[data-test="chat-picker"] label')).toEqual([
      "Cara",
      "Storyteller (storyteller)",
    ]);
    await wrapper.find('[data-test="pick-Cara"] input').setValue(true);
    await click(wrapper, '[data-test="chat-picker-confirm"]');
    expect(client.view.value.conversations.invites).toMatchObject([
      { conversation: "c5", from: "p2", to: "p3" },
    ]);
  });

  it("leaving goes back to the square", async () => {
    const { wrapper, client } = mountWithGame(PlacesPanel, {
      state: aliceAndBob(),
      me: "p1",
    });
    await click(wrapper, '[data-test="chat-leave"]');
    // Bob was left alone, so the chat ended
    expect(client.view.value.conversations.byId).toEqual({});
    expect(wrapper.find('[data-test="chat-leave"]').exists()).toBe(false);
  });

  it("storytellers enter any chat, and see the spectators and where they are", async () => {
    const state = run(aliceAndBob(), [
      "spec",
      { type: "enterConversation", conversation: "c5" },
    ]);
    const { wrapper, client } = mountWithGame(PlacesPanel, { state });
    expect(wrapper.find('[data-test="chat-request"]').exists()).toBe(false);
    expect(
      texts(wrapper, '[data-test="place-chat"] [data-test="place-spectator"]'),
    ).toEqual(["Spectator"]);
    await click(wrapper, '[data-test="chat-enter"]');
    expect(client.view.value.conversations.byId.c5.members).toEqual([
      "p1",
      "p2",
      "st",
    ]);
  });

  it("players never see spectators", () => {
    const state = run(aliceAndBob(), [
      "spec",
      { type: "enterConversation", conversation: "c5" },
    ]);
    const { wrapper } = mountWithGame(PlacesPanel, { state, me: "p1" });
    expect(wrapper.find('[data-test="place-spectator"]').exists()).toBe(false);
    expect(wrapper.text()).not.toContain("Spectator");
  });

  it("spectators listen in, and see only where they are themselves", async () => {
    const { wrapper, client } = mountWithGame(PlacesPanel, {
      state: aliceAndBob(),
      me: "spec",
    });
    expect(wrapper.find('[data-test="chat-start"]').exists()).toBe(false);
    expect(wrapper.find('[data-test="chat-enter"]').text()).toContain(
      "Listen in",
    );
    await click(wrapper, '[data-test="chat-enter"]');
    expect(client.view.value.spectatorLocations).toEqual({ spec: "c5" });
    expect(texts(wrapper, '[data-test="place-spectator"]')).toEqual([
      "you, listening",
    ]);
  });

  it("at night players can't start chats or ask to join", () => {
    const state = run(
      seatedGame(),
      ["st", { type: "startConversation", with: ["p1"] }],
      ["p1", { type: "respondToInvite", invite: "i6", accept: true }],
      ["st", { type: "setPhase", time: "night" }],
    );
    const { wrapper } = mountWithGame(PlacesPanel, { state, me: "p2" });
    expect(wrapper.find('[data-test="chat-start"]').exists()).toBe(false);
    expect(wrapper.find('[data-test="chat-request"]').exists()).toBe(false);
    expect(wrapper.text()).toContain(
      "only the storyteller starts private chats",
    );
  });

  it("sends one command per click: buttons wait while one is in flight", async () => {
    const state = run(seatedGame(), [
      "p1",
      { type: "startConversation", with: ["p2"] },
    ]);
    const { wrapper, client } = mountWithGame(PlacesPanel, { state, me: "p2" });
    const real = client.send.bind(client);
    let release;
    const send = vi.spyOn(client, "send").mockImplementation(
      (command) =>
        new Promise((resolve) => {
          release = () => resolve(real(command));
        }),
    );
    const accept = wrapper.find('[data-test="chat-invite-accept"]');
    await accept.trigger("click");
    await accept.trigger("click");
    expect(send).toHaveBeenCalledTimes(1);
    expect(accept.attributes("disabled")).toBeDefined();
    expect(
      wrapper.find('[data-test="chat-invite-decline"]').attributes("disabled"),
    ).toBeDefined();
    release();
    await flush();
    expect(client.view.value.conversations.byId.c5.members).toEqual([
      "p1",
      "p2",
    ]);
    expect(
      wrapper.find('[data-test="chat-leave"]').attributes("disabled"),
    ).toBe(undefined);
  });

  it("drops picked people who are no longer candidates before sending", async () => {
    const { wrapper, client, ui } = mountWithGame(PlacesPanel, {
      state: aliceAndBob(),
      me: "p1",
    });
    await click(wrapper, '[data-test="chat-invite-more"]');
    // Cara was picked, then got invited by Bob meanwhile; st is still free
    ui.chatPicker.selected = ["p3", "st"];
    client.act(as("p2"), {
      type: "inviteToConversation",
      conversation: "c5",
      with: ["p3"],
    });
    await flush();
    await click(wrapper, '[data-test="chat-picker-confirm"]');
    expect(
      client.view.value.conversations.invites.map((i) => [i.from, i.to]),
    ).toEqual([
      ["p2", "p3"],
      ["p1", "st"],
    ]);
    expect(ui.chatPicker).toBeNull();
  });
});

describe("SidePanel", () => {
  it("isn't offered in the offline grimoire (nobody to talk to)", () => {
    const { wrapper } = mountWithGame(SidePanel);
    expect(wrapper.find('[data-test="panel-toggle"]').exists()).toBe(false);
  });

  it("opens the chats panel, and badges what waits for you", async () => {
    const state = run(seatedGame(), [
      "p1",
      { type: "startConversation", with: ["p2"] },
    ]);
    const { wrapper } = mountWithGame(SidePanel, { state, me: "p2" });
    expect(wrapper.find('[data-test="panel-badge"]').text()).toBe("1");
    expect(wrapper.find('[data-test="side-panel"]').exists()).toBe(false);
    await click(wrapper, '[data-test="panel-toggle"]');
    expect(wrapper.find('[data-test="places"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="panel-toggle"]').text()).toContain(
      "Voice",
    );
    expect(wrapper.find('[data-test="chat-invite"]').exists()).toBe(true);
  });

  it("moves focus into the panel, and Escape closes it and focuses the button", async () => {
    const { wrapper, ui } = mountWithGame(SidePanel, {
      state: aliceAndBob(),
      me: "p1",
      mount: { attachTo: document.body },
    });
    await click(wrapper, '[data-test="panel-toggle"]');
    expect(document.activeElement).toBe(
      wrapper.find('[data-test="side-panel"]').element,
    );
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await flush();
    expect(ui.isPanelOpen).toBe(false);
    expect(wrapper.find('[data-test="side-panel"]').exists()).toBe(false);
    expect(document.activeElement).toBe(
      wrapper.find('[data-test="panel-toggle"]').element,
    );
  });

  it("toasts new invites and join requests", async () => {
    const { client } = mountWithGame(SidePanel, {
      state: seatedGame(),
      me: "p2",
    });
    // another member's command, applied to the same game
    client.act(as("p1"), { type: "startConversation", with: ["p2"] });
    await flush();
    client.act(as("p3"), { type: "requestToJoin", conversation: "c5" });
    await flush();
    expect(dialogs.toasts.map((t) => t.message)).toContain(
      "Alice invites you to a private chat",
    );
  });

  it("explains that nightfall ended your chat", async () => {
    const { client } = mountWithGame(SidePanel, {
      state: aliceAndBob(),
      me: "p1",
    });
    client.act(as("st"), { type: "setPhase", time: "night" });
    await flush();
    expect(dialogs.toasts.map((t) => t.message).join("\n")).toContain(
      "Night falls: your private chat ended",
    );
  });
});

describe("seats", () => {
  const mountSeat = (state, seat, me = "st") =>
    mountWithGame(Player, { state, me, props: { seat } });

  it("show who is away in a private chat, and who is in yours", () => {
    const state = aliceAndBob();
    const [s1, s2, s3] = state.public.seats;
    const cara = mountSeat(state, s1, "p3").wrapper;
    expect(cara.find('[data-test="seat-in-chat"]').attributes("title")).toBe(
      "Away in Private chat 1",
    );
    const bob = mountSeat(state, s1, "p2").wrapper;
    expect(bob.find('[data-test="seat-in-chat"]').classes()).toContain(
      "with-me",
    );
    expect(
      mountSeat(state, s3, "p1")
        .wrapper.find('[data-test="seat-in-chat"]')
        .exists(),
    ).toBe(false);
    expect(s2).toBeTruthy();
  });

  it("are picked by clicking them while choosing people", async () => {
    const state = seatedGame();
    const [, s2] = state.public.seats;
    const { wrapper, ui } = mountSeat(state, s2, "p1");
    expect(wrapper.find('[data-test="seat-chat-pick"]').exists()).toBe(false);
    ui.chatPicker = { conversation: null, selected: [] };
    await flush();
    await click(wrapper, '[data-test="seat-chat-pick"]');
    expect(ui.chatPicker.selected).toEqual(["p2"]);
    await click(wrapper, '[data-test="seat-chat-pick"]');
    expect(ui.chatPicker.selected).toEqual([]);
  });

  it("offer 'Invite to private chat' in their menu", async () => {
    const state = seatedGame();
    const [, s2] = state.public.seats;
    const { wrapper, client } = mountSeat(state, s2, "p1");
    await click(wrapper, ".player > .name");
    await click(wrapper, '[data-test="seat-invite-to-chat"]');
    expect(client.view.value.conversations.invites).toMatchObject([
      { from: "p1", to: "p2" },
    ]);
  });
});

describe("conversation helpers", () => {
  it("says which chats nightfall ended, and whether you were in one", () => {
    const day = aliceAndBob();
    const night = must(day, as("st"), { type: "setPhase", time: "night" });
    expect(endedAtNightfall(view(day, "p1"), view(night, "p1"))).toEqual({
      ended: 1,
      mine: true,
    });
    expect(endedAtNightfall(view(day, "p3"), view(night, "p3"))).toEqual({
      ended: 1,
      mine: false,
    });
    expect(endedAtNightfall(view(night, "p3"), view(night, "p3"))).toBeNull();
  });

  it("lists the town square first, players in seat order", () => {
    const list = places(view(aliceAndBob(), "st"));
    expect(list.map((p) => p.name)).toEqual([
      "Town square",
      "Private chat 1",
      "Potion Shop",
      "Tower",
      "Cathedral",
      "Campfire",
      "Riverside",
    ]);
    expect(list[0].members.map((m) => m.id)).toEqual(["p3", "st"]);
    expect(list[0].isMine).toBe(true);
  });
});

describe("VoiceControls", () => {
  it("is hidden without voice", () => {
    const { wrapper } = mountWithGame(VoiceControls, { state: aliceAndBob() });
    expect(wrapper.find('[data-test="voice-place"]').exists()).toBe(false);
  });
});
