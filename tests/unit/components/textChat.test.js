import { describe, expect, it, vi } from "vitest";
import App from "@/App.vue";
import LeftDock from "@/components/layout/LeftDock.vue";
import Player from "@/components/Player.vue";
import { settle, state as dialogs } from "@/utils/dialog";
import {
  as,
  must,
  mountWithGame,
  seatedGame,
  SYSTEM,
} from "../../helpers/game.ts";

// the app opens on the landing page unless a live game is open; these tests
// drive the game itself
vi.mock("@/game/landing.ts", async (importOriginal) => ({
  ...(await importOriginal()),
  showsLanding: () => false,
}));

// seatedGame(): storyteller "st", players p1 Alice (s1), p2 Bob (s2), p3 Cara
// (s3), s4 an empty seat labelled Dan; spectator "spec". Alice's neighbours
// are Bob and the empty seat: only Bob. Cara's are Bob and the empty seat.

const flush = () => new Promise((r) => setTimeout(r));

const run = (state, ...steps) =>
  steps.reduce((s, [who, command]) => must(s, as(who), command), state);

const say = (channel, text, to) => ({
  type: "sendMessage",
  channel,
  ...(to ? { to } : {}),
  text,
});

/** Bob writes in public and to Alice; the spectator in their room. */
const chatted = () =>
  run(
    seatedGame(),
    ["p2", say("public", "hello all")],
    ["p2", say("neighbour", "psst Alice", "p1")],
    ["spec", say("spectators", "hi watchers")],
  );

/** Mount the left edge as `me`, the TEXT panel docked (default) or closed. */
async function mountPanel(state, me, { open = true, thread = null } = {}) {
  const mounted = mountWithGame(LeftDock, {
    state,
    me,
    ui: { chatThread: thread },
    layout: { left: open ? "text" : null },
  });
  await flush();
  return mounted;
}

const tabs = (wrapper) =>
  wrapper
    .findAll('[data-test="chat-thread-tab"]')
    .map((t) => t.find(".thread-name").text());

const tab = (wrapper, thread) =>
  wrapper.find(`[data-test="chat-thread-tab"][data-thread="${thread}"]`);

const messages = (wrapper) =>
  wrapper
    .findAll('[data-test="chat-message"]')
    .map(
      (m) =>
        `${m.find('[data-test="chat-message-from"]').text()}: ${m.find(".text").text()}`,
    );

describe("TextChatPanel threads", () => {
  it("a player: Public, Storyteller and each neighbour, never a non-neighbour", async () => {
    const { wrapper } = await mountPanel(seatedGame(), "p1");
    expect(tabs(wrapper)).toEqual(["Public", "Storyteller", "Bob"]);
    const bob = await mountPanel(seatedGame(), "p2");
    expect(tabs(bob.wrapper)).toEqual([
      "Public",
      "Storyteller",
      "Alice",
      "Cara",
    ]);
  });

  it("a player's Public, Storyteller and neighbour tabs are always there, at night too, with no messages", async () => {
    const night = run(seatedGame(), [
      "st",
      { type: "setPhase", time: "night" },
    ]);
    expect(night.chat).toEqual({});
    const { wrapper, client } = await mountPanel(night, "p2", {
      thread: "dm:p2:p3",
    });
    expect(tabs(wrapper)).toEqual(["Public", "Storyteller", "Alice", "Cara"]);
    // and Bob can write to Cara at once
    await wrapper.find('[data-test="chat-input"]').setValue("still up?");
    await wrapper.find('[data-test="chat-composer"]').trigger("submit");
    await flush();
    expect(client.view.value.chat["dm:p2:p3"].messages[0].text).toBe(
      "still up?",
    );
  });

  it("a storyteller: every thread, the spectator room and DMs included", async () => {
    const state = run(chatted(), ["p3", say("storyteller", "a question")]);
    const { wrapper } = await mountPanel(state, "st");
    expect(tabs(wrapper)).toEqual([
      "Public",
      "Cara (Storyteller)",
      "Alice & Bob",
      "Spectators",
    ]);
    await tab(wrapper, "dm:p1:p2").trigger("click");
    expect(messages(wrapper)).toEqual(["Bob: psst Alice"]);
    // storytellers read DMs but don't write in them
    expect(wrapper.find('[data-test="chat-composer"]').exists()).toBe(false);
    expect(wrapper.find('[data-test="chat-read-only"]').text()).toBe(
      "Only these two players write here.",
    );
  });

  it("a spectator: Public read-only, and the spectator room", async () => {
    const { wrapper } = await mountPanel(chatted(), "spec");
    expect(tabs(wrapper)).toEqual(["Public", "Spectators"]);
    expect(messages(wrapper)).toEqual(["Bob: hello all"]);
    expect(wrapper.find('[data-test="chat-composer"]').exists()).toBe(false);
    expect(wrapper.find('[data-test="chat-read-only"]').text()).toContain(
      "can read the public chat but not write",
    );
    await tab(wrapper, "spectators").trigger("click");
    expect(messages(wrapper)).toEqual(["Spectator: hi watchers"]);
    expect(wrapper.find('[data-test="chat-input"]').exists()).toBe(true);
  });

  it("players never see the spectator room", async () => {
    const { wrapper } = await mountPanel(chatted(), "p1");
    expect(tabs(wrapper)).not.toContain("Spectators");
    expect(wrapper.text()).not.toContain("hi watchers");
  });

  it("is docked by default; closing it is remembered by this browser", async () => {
    const first = mountWithGame(LeftDock, { state: seatedGame(), me: "p1" });
    await flush();
    expect(first.layout.state.left).toBe("text");
    expect(first.wrapper.find('[data-test="chat-panel"]').exists()).toBe(true);
    expect(
      first.wrapper
        .find('[data-test="chat-toggle"]')
        .attributes("aria-expanded"),
    ).toBe("true");
    await first.wrapper.find('[data-test="panel-close"]').trigger("click");
    expect(first.layout.state.left).toBe(null);
    expect(first.wrapper.find('[data-test="chat-panel"]').exists()).toBe(false);
    // a new page load (a fresh store) keeps it closed
    const again = mountWithGame(LeftDock, { state: seatedGame(), me: "p1" });
    expect(again.layout.state.left).toBe(null);
    await again.wrapper.find('[data-test="chat-toggle"]').trigger("click");
    const third = mountWithGame(LeftDock, { state: seatedGame(), me: "p1" });
    expect(third.layout.state.left).toBe("text");
  });

  it("isn't there outside a live game", () => {
    const { wrapper } = mountWithGame(LeftDock, {});
    expect(wrapper.find('[data-test="chat-toggle"]').exists()).toBe(false);
    expect(wrapper.find('[data-test="chat-panel"]').exists()).toBe(false);
  });
});

describe("TextChatPanel unread", () => {
  it("counts others' messages on the tab and each thread until read", async () => {
    const { wrapper, layout } = await mountPanel(chatted(), "p1", {
      open: false,
    });
    expect(wrapper.find('[data-test="chat-badge"]').text()).toBe("2");
    layout.openLeft("text");
    await flush();
    // Public is open, so read; Bob's DM still waits
    expect(wrapper.find('[data-test="chat-badge"]').text()).toBe("1");
    expect(
      tab(wrapper, "dm:p1:p2").find('[data-test="chat-thread-unread"]').text(),
    ).toBe("1");
    await tab(wrapper, "dm:p1:p2").trigger("click");
    await flush();
    expect(wrapper.find('[data-test="chat-badge"]').exists()).toBe(false);
  });

  it("doesn't count your own messages, and counts new ones in other threads", async () => {
    const { wrapper, client } = await mountPanel(seatedGame(), "p1");
    client.act(as("p1"), say("public", "mine"));
    await flush();
    expect(wrapper.find('[data-test="chat-badge"]').exists()).toBe(false);
    client.act(as("st"), say("storyteller", "from the ST", "p1"));
    await flush();
    expect(wrapper.find('[data-test="chat-badge"]').text()).toBe("1");
  });
});

describe("TextChatPanel composer", () => {
  it("Enter sends to the open thread; Shift+Enter doesn't", async () => {
    const { wrapper, client } = await mountPanel(seatedGame(), "p1", {
      thread: "dm:p1:p2",
    });
    const input = wrapper.find('[data-test="chat-input"]');
    await input.setValue("line one");
    await input.trigger("keydown", { key: "Enter", shiftKey: true });
    await flush();
    expect(client.view.value.chat["dm:p1:p2"]).toBeUndefined();
    await input.trigger("keydown", { key: "Enter" });
    await flush();
    expect(client.view.value.chat["dm:p1:p2"].messages).toMatchObject([
      { from: "p1", text: "line one" },
    ]);
    expect(input.element.value).toBe("");
    expect(messages(wrapper)).toEqual(["Alice: line one"]);
  });

  it("a player writes to the storytellers before any message is there", async () => {
    const player = await mountPanel(seatedGame(), "p3", {
      thread: "st:p3",
    });
    await player.wrapper.find('[data-test="chat-input"]').setValue("hi ST");
    await player.wrapper.find('[data-test="chat-composer"]').trigger("submit");
    await flush();
    const state = player.client.view.value;
    expect(state.chat["st:p3"].messages[0].text).toBe("hi ST");
  });

  it("counts characters as the engine does and refuses too long a message", async () => {
    const { wrapper } = await mountPanel(seatedGame(), "p1");
    const input = wrapper.find('[data-test="chat-input"]');
    await input.setValue("  " + "😀".repeat(500) + "  ");
    expect(wrapper.find('[data-test="chat-count"]').text()).toBe("500/500");
    expect(
      wrapper.find('[data-test="chat-send"]').attributes("disabled"),
    ).toBeUndefined();
    await input.setValue("x".repeat(501));
    expect(wrapper.find('[data-test="chat-count"]').classes()).toContain(
      "over",
    );
    expect(
      wrapper.find('[data-test="chat-send"]').attributes("disabled"),
    ).toBeDefined();
    await input.setValue("   ");
    expect(
      wrapper.find('[data-test="chat-send"]').attributes("disabled"),
    ).toBeDefined();
  });

  it("a player who is no longer a neighbour reads the old thread but can't reply", async () => {
    // Bob and Cara swap: Alice's neighbour is Cara now
    const [, b, c] = seatedGame().public.seats;
    const state = run(chatted(), ["st", { type: "swapSeats", a: b, b: c }]);
    const { wrapper } = await mountPanel(state, "p1", { thread: "dm:p1:p2" });
    expect(tabs(wrapper)).toEqual(["Public", "Storyteller", "Bob", "Cara"]);
    expect(messages(wrapper)).toEqual(["Bob: psst Alice"]);
    expect(wrapper.find('[data-test="chat-read-only"]').text()).toContain(
      "no longer neighbours",
    );
  });
});

describe("TextChatPanel moderation and safety", () => {
  it("storytellers remove a message: everyone sees a tombstone, not the text", async () => {
    const { wrapper, client } = await mountPanel(chatted(), "st");
    expect(wrapper.findAll('[data-test="chat-delete"]')).toHaveLength(1);
    await wrapper.find('[data-test="chat-delete"]').trigger("click");
    await flush();
    expect(dialogs.queue[0].type).toBe("confirm");
    settle(true);
    await flush();
    expect(client.view.value.chat.public.messages[0]).toMatchObject({
      removed: true,
      text: "",
    });
    expect(wrapper.find('[data-test="chat-message-removed"]').text()).toBe(
      "Message removed by a storyteller",
    );
    expect(wrapper.find('[data-test="chat-delete"]').exists()).toBe(false);

    const alice = await mountPanel(
      run(chatted(), ["st", { type: "deleteMessage", thread: "public", n: 1 }]),
      "p1",
    );
    expect(alice.wrapper.text()).toContain("Message removed by a storyteller");
    expect(alice.wrapper.text()).not.toContain("hello all");
    // only storytellers remove
    expect(alice.wrapper.find('[data-test="chat-delete"]').exists()).toBe(
      false,
    );
  });

  it("shows hostile names and messages as plain text", async () => {
    const hostile = '<img src=x onerror="window.pwned=1"><b>bold</b>';
    let state = seatedGame();
    state = must(state, SYSTEM, {
      type: "setMemberName",
      member: "p2",
      name: "<script>x</script>",
    });
    state = run(state, ["p2", say("public", hostile)]);
    const { wrapper } = await mountPanel(state, "p1");
    const panel = wrapper.find('[data-test="chat-panel"]');
    expect(panel.find("img").exists()).toBe(false);
    expect(panel.find("b").exists()).toBe(false);
    expect(panel.find("script").exists()).toBe(false);
    expect(wrapper.find('[data-test="chat-message-text"]').text()).toBe(
      hostile,
    );
    expect(wrapper.find('[data-test="chat-message-from"]').text()).toBe(
      "<script>x</script>",
    );
    expect(window.pwned).toBeUndefined();
  });

  it("shows the sender's current pronouns after their name, as text (#307)", async () => {
    const hostile = '<img src=x onerror="window.pwned=2">';
    let state = run(
      seatedGame(),
      ["p2", say("public", "hello")],
      ["p3", say("public", "hi")],
    );
    state = must(state, SYSTEM, {
      type: "setMemberPronouns",
      member: "p2",
      pronouns: "he/him",
    });
    state = must(state, SYSTEM, {
      type: "setMemberPronouns",
      member: "p3",
      pronouns: hostile,
    });
    const { wrapper } = await mountPanel(state, "p1");
    const shown = wrapper
      .findAll('[data-test="chat-message"]')
      .map((m) => m.find('[data-test="chat-message-pronouns"]').text());
    expect(shown).toEqual(["he/him", hostile]);
    expect(wrapper.find('[data-test="chat-panel"]').find("img").exists()).toBe(
      false,
    );
    expect(window.pwned).toBeUndefined();
    // a sender who left has none
    const gone = must(state, SYSTEM, { type: "removeMember", member: "p2" });
    const after = await mountPanel(gone, "p1");
    expect(
      after.wrapper.findAll('[data-test="chat-message-pronouns"]'),
    ).toHaveLength(1);
  });

  it('shows "Deleted player" for a sender with no id and no name', async () => {
    const state = run(seatedGame(), ["p2", say("public", "old news")]);
    Object.assign(state.chat.public.messages[0], { from: null, name: "" });
    const { wrapper } = await mountPanel(state, "p1");
    expect(messages(wrapper)).toEqual(["Deleted player: old news"]);
  });
});

describe("the envelope on a token", () => {
  const mountSeat = (me, index) => {
    const state = seatedGame();
    const mounted = mountWithGame(Player, {
      state,
      me,
      props: { seat: state.public.seats[index] },
    });
    mounted.ui.isInviting = true;
    return mounted;
  };
  const envelope = '[data-test="seat-message"]';

  it("shows on a neighbour's token and opens your DM with them", async () => {
    const { wrapper, ui, layout } = mountSeat("p1", 1);
    layout.state.left = null;
    await flush();
    await wrapper.find(envelope).trigger("click");
    expect(layout.state.left).toBe("text");
    expect(ui.chatThread).toBe("dm:p1:p2");
    expect(ui.isInviting).toBe(false);
  });

  it("isn't on a non-neighbour's token, your own, or for a spectator", async () => {
    for (const [me, index] of [
      ["p1", 2],
      ["p1", 0],
      ["spec", 1],
    ]) {
      const { wrapper } = mountSeat(me, index);
      await flush();
      expect(wrapper.find(envelope).exists(), `${me} at ${index}`).toBe(false);
    }
  });

  it("lets a storyteller message any player", async () => {
    const { wrapper, ui } = mountSeat("st", 2);
    await flush();
    await wrapper.find(envelope).trigger("click");
    expect(ui.chatThread).toBe("st:p3");
  });

  it("isn't there outside invite mode", async () => {
    const { wrapper, ui } = mountSeat("p1", 1);
    ui.isInviting = false;
    await flush();
    expect(wrapper.find(envelope).exists()).toBe(false);
  });
});

describe("typing in the composer", () => {
  it("never triggers the app's shortcuts, and the storyteller's new thread opens", async () => {
    const state = seatedGame();
    const { wrapper, ui } = mountWithGame(App, {
      state,
      me: "p1",
      mount: {
        attachTo: document.body,
        global: { stubs: { Vote: { template: "<div class='vote'/>" } } },
      },
    });
    await flush();
    const input = wrapper.find('[data-test="chat-input"]').element;
    const before = ui.isPublic;
    for (const key of ["Enter", "Backspace", "g", " ", "r"]) {
      input.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true }));
    }
    await flush();
    expect(ui.isInviting).toBe(false);
    expect(ui.isPublic).toBe(before);
    expect(ui.modals.reference).toBe(false);
  });
});

describe("the text chat in a floating window", () => {
  it("brings its window forward from the envelope, and typing there never triggers shortcuts", async () => {
    const { wrapper, ui, layout } = mountWithGame(App, {
      state: seatedGame(),
      me: "p1",
      layout: { left: null, floating: ["voice", "text"] },
      mount: {
        attachTo: document.body,
        global: { stubs: { Vote: { template: "<div class='vote'/>" } } },
      },
    });
    layout.state.rects = {
      voice: { x: 40, y: 40, w: 300, h: 300 },
      text: { x: 60, y: 60, w: 300, h: 300 },
    };
    layout.bringToFront("voice");
    await flush();
    const windows = wrapper.findAll('[data-test="floating-window"]');
    expect(windows.map((w) => w.attributes("data-panel"))).toEqual([
      "text",
      "voice",
    ]);
    ui.openChat("dm:p1:p2");
    await flush();
    expect(layout.state.floating).toEqual(["voice", "text"]);
    expect(layout.state.left).toBe(null);
    const input = wrapper.find(
      '[data-test="floating-window"][data-panel="text"] [data-test="chat-input"]',
    ).element;
    for (const key of ["g", "r", "n", "Enter", "Backspace", " "]) {
      input.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true }));
    }
    await flush();
    expect(ui.isPublic).toBe(false);
    expect(ui.modals.reference).toBe(false);
    expect(ui.modals.nightOrder).toBe(false);
    expect(ui.isInviting).toBe(false);
  });
});
