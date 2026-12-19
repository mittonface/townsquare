import { describe, expect, it, vi } from "vitest";
import PlacesPanel from "@/components/PlacesPanel.vue";
import LeftDock from "@/components/layout/LeftDock.vue";
import ConversationNotices from "@/components/ConversationNotices.vue";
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

/** "Name order" of each Chat Request row. */
const rows = (wrapper) =>
  wrapper
    .findAll('[data-test="chat-request-row"]')
    .map(
      (r) =>
        `${r.find('[data-test="chat-request-from"]').text()} ${r.find('[data-test="chat-request-order"]').text()}`,
    );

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

  it("shows people's pronouns after their names in chats and rooms (#307)", () => {
    let state = run(aliceAndBob(), [
      "p3",
      { type: "enterRoom", room: "tower" },
    ]);
    for (const [member, pronouns] of [
      ["p2", "he/him"],
      ["p3", "she/her"],
    ]) {
      state = must(
        state,
        { kind: "system" },
        { type: "setMemberPronouns", member, pronouns },
      );
    }
    const { wrapper } = mountWithGame(PlacesPanel, { state, me: "p1" });
    expect(wrapper.find('[data-test="place-chat"]').find(".names").text()).toBe(
      "Alice, Bob (he/him)",
    );
    expect(texts(wrapper, '[data-test="room-occupant"]')).toContain(
      "Cara (she/her)",
    );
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

  it("Request Private Chat turns invite mode on and off", async () => {
    const { wrapper, ui } = mountWithGame(PlacesPanel, {
      state: seatedGame(),
      me: "p1",
    });
    expect(ui.isInviting).toBe(false);
    await click(wrapper, '[data-test="chat-start"]');
    expect(ui.isInviting).toBe(true);
    expect(
      wrapper.find('[data-test="chat-start"]').attributes("aria-pressed"),
    ).toBe("true");
    await click(wrapper, '[data-test="chat-start"]');
    expect(ui.isInviting).toBe(false);
  });

  it("lists Chat Requests at the top, numbered in the order received", async () => {
    const state = run(
      seatedGame(),
      ["p3", { type: "startConversation", with: ["p2"] }],
      ["p1", { type: "startConversation", with: ["p2"] }],
    );
    const { wrapper } = mountWithGame(PlacesPanel, { state, me: "p2" });
    // the section sits right after the header
    expect(wrapper.element.children[1].getAttribute("data-test")).toBe(
      "chat-requests",
    );
    expect(rows(wrapper)).toEqual(["Cara 1", "Alice 2"]);
    expect(
      wrapper.find('[data-test="chat-request-row"] .incoming').text(),
    ).toBe("←");
  });

  it("accepting a request moves you into the chat shown in the panel", async () => {
    const state = run(
      seatedGame(),
      ["p3", { type: "startConversation", with: ["p2"] }],
      ["p1", { type: "startConversation", with: ["p2"] }],
    );
    const { wrapper, client } = mountWithGame(PlacesPanel, { state, me: "p2" });
    await click(wrapper, '[data-test="chat-invite-accept"]');
    expect(client.view.value.conversations.byId.c5.members).toEqual([
      "p3",
      "p2",
    ]);
    expect(wrapper.find('[data-test="place-here"]').text()).toBe(
      "You're in Private chat 1",
    );
  });

  it("numbers the requests still pending: rejecting the first renumbers the rest", async () => {
    const state = run(
      seatedGame(),
      ["p3", { type: "startConversation", with: ["p2"] }],
      ["p1", { type: "startConversation", with: ["p2"] }],
    );
    const { wrapper, client } = mountWithGame(PlacesPanel, { state, me: "p2" });
    await click(wrapper, '[data-test="chat-invite-decline"]');
    // Cara stays in her chat, alone (#188)
    expect(client.view.value.conversations.byId.c5.members).toEqual(["p3"]);
    expect(rows(wrapper)).toEqual(["Alice 1"]);
  });

  it("renders a hostile name as text", () => {
    const state = run(seatedGame(), [
      "p1",
      { type: "startConversation", with: ["p2"] },
    ]);
    state.members.p1.name = '<img src=x onerror="alert(1)">';
    const { wrapper } = mountWithGame(PlacesPanel, { state, me: "p2" });
    expect(wrapper.find('[data-test="chat-request-from"]').text()).toBe(
      '<img src=x onerror="alert(1)">',
    );
    expect(wrapper.find("img").exists()).toBe(false);
  });

  it("declining leaves the inviter in their chat, alone (#188)", async () => {
    const state = run(seatedGame(), [
      "p1",
      { type: "startConversation", with: ["p2"] },
    ]);
    const { wrapper, client } = mountWithGame(PlacesPanel, { state, me: "p2" });
    await click(wrapper, '[data-test="chat-invite-decline"]');
    expect(client.view.value.conversations.byId.c5.members).toEqual(["p1"]);
    expect(client.view.value.conversations.invites).toEqual([]);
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

  it("a member's Invite button turns on invite mode too", async () => {
    const { wrapper, ui } = mountWithGame(PlacesPanel, {
      state: aliceAndBob(),
      me: "p2",
    });
    await click(wrapper, '[data-test="chat-invite-more"]');
    expect(ui.isInviting).toBe(true);
  });

  it("leaving goes back to the square", async () => {
    const { wrapper, client } = mountWithGame(PlacesPanel, {
      state: aliceAndBob(),
      me: "p1",
    });
    await click(wrapper, '[data-test="chat-leave"]');
    // Bob stays in it, alone, until he leaves too (#188)
    expect(client.view.value.conversations.byId.c5.members).toEqual(["p2"]);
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

  it("at night shows another player the storyteller's chat with only the storyteller in it (#164)", () => {
    const state = run(
      seatedGame(),
      ["st", { type: "setPhase", time: "night" }],
      ["st", { type: "startConversation", with: ["p1"] }],
      ["p1", { type: "respondToInvite", invite: "i6", accept: true }],
    );
    const { wrapper } = mountWithGame(PlacesPanel, { state, me: "p2" });
    const chat = wrapper.find('[data-test="place-chat"] .names');
    expect(chat.find(".storyteller").exists()).toBe(true);
    expect(chat.text()).not.toContain("Alice");
    // Alice is where the view puts her: the town square
    const square = places(view(state, "p2")).find((p) => p.kind === "square");
    expect(square.members.map((m) => m.id)).toContain("p1");
    // Alice herself sees who she's with
    const alice = mountWithGame(PlacesPanel, { state, me: "p1" }).wrapper;
    expect(alice.find('[data-test="place-chat"] .names').text()).toContain(
      "Alice",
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
});

describe("the VOICE tab", () => {
  it("isn't offered without anyone to talk to", () => {
    const { wrapper } = mountWithGame(LeftDock);
    expect(wrapper.find('[data-test="panel-toggle"]').exists()).toBe(false);
  });

  it("opens the chats panel, and badges what waits for you", async () => {
    const state = run(seatedGame(), [
      "p1",
      { type: "startConversation", with: ["p2"] },
    ]);
    const { wrapper } = mountWithGame(LeftDock, {
      state,
      me: "p2",
      layout: { left: null },
    });
    expect(wrapper.find('[data-test="panel-badge"]').text()).toBe("1");
    expect(wrapper.find('[data-test="places"]').exists()).toBe(false);
    await click(wrapper, '[data-test="panel-toggle"]');
    expect(wrapper.find('[data-test="places"]').exists()).toBe(true);
    expect(wrapper.find('[data-test="panel-toggle"]').text()).toContain(
      "Voice",
    );
    expect(wrapper.find('[data-test="chat-request-row"]').exists()).toBe(true);
  });

  it("moves focus into the panel, and Escape closes it and focuses the button", async () => {
    const { wrapper, layout } = mountWithGame(LeftDock, {
      state: aliceAndBob(),
      me: "p1",
      layout: { left: null },
      mount: { attachTo: document.body },
    });
    await click(wrapper, '[data-test="panel-toggle"]');
    const panel = '[data-test="left-panel"][data-panel="voice"]';
    expect(document.activeElement).toBe(wrapper.find(panel).element);
    document.activeElement.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    await flush();
    expect(layout.state.left).toBe(null);
    expect(wrapper.find(panel).exists()).toBe(false);
    expect(document.activeElement).toBe(
      wrapper.find('[data-test="panel-toggle"]').element,
    );
  });

  it("toasts new invites and join requests", async () => {
    const { client } = mountWithGame(ConversationNotices, {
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
    const { client } = mountWithGame(ConversationNotices, {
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

  it("offer a voice-invite bubble in invite mode, which invites them", async () => {
    const state = seatedGame();
    const [, s2] = state.public.seats;
    const { wrapper, ui, client } = mountSeat(state, s2, "p1");
    const bubble = '[data-test="seat-invite-voice"]';
    expect(wrapper.find(bubble).exists()).toBe(false);
    ui.isInviting = true;
    await flush();
    await click(wrapper, bubble);
    expect(client.view.value.conversations.invites).toMatchObject([
      { from: "p1", to: "p2" },
    ]);
    // they are invited now: no bubble for them any more
    expect(wrapper.find(bubble).exists()).toBe(false);
  });

  it("show no bubble on your own seat, to spectators, or to players at night", async () => {
    const bubble = '[data-test="seat-invite-voice"]';
    const state = seatedGame();
    const [s1, s2] = state.public.seats;
    const shows = async (game, seat, me) => {
      const { wrapper, ui } = mountSeat(game, seat, me);
      ui.isInviting = true;
      await flush();
      return wrapper.find(bubble).exists();
    };
    expect(await shows(state, s1, "p1")).toBe(false);
    expect(await shows(state, s2, "spec")).toBe(false);
    const night = run(state, ["st", { type: "setPhase", time: "night" }]);
    expect(await shows(night, s2, "p1")).toBe(false);
    // storytellers' invites stand at night
    expect(await shows(night, s2, "st")).toBe(true);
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
