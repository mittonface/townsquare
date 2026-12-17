import { describe, expect, it, vi } from "vitest";
import App from "@/App.vue";
import Player from "@/components/Player.vue";
import { isTyping, shortcutBlocked } from "@/utils/shortcuts.ts";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

// the app opens on the landing page unless a live game is open; these tests
// drive the game itself
vi.mock("@/game/landing.ts", async (importOriginal) => ({
  ...(await importOriginal()),
  showsLanding: () => false,
}));

// Enter starts and stops invite mode, Backspace leaves the private chat or
// public room; neither fires while typing, with a modifier or in a modal.

const mountApp = (options = {}) =>
  mountWithGame(App, {
    mount: {
      attachTo: document.body,
      global: { stubs: { Vote: { template: "<div class='vote'/>" } } },
    },
    ...options,
  });

const flush = () => new Promise((r) => setTimeout(r));

/** Release `key` on `target` (default the app), like the keyboard does. */
const press = async (wrapper, key, init = {}, target = null) => {
  const el = target ?? wrapper.find("#app").element;
  el.dispatchEvent(new KeyboardEvent("keyup", { key, bubbles: true, ...init }));
  await flush();
};

const run = (state, ...steps) =>
  steps.reduce((s, [who, command]) => must(s, as(who), command), state);

/** An element in the app, for a keyup to start from. */
const addToApp = (wrapper, html) => {
  const holder = document.createElement("div");
  holder.innerHTML = html;
  const el = holder.firstElementChild;
  wrapper.find("#app").element.appendChild(el);
  return el;
};

describe("Enter: invite mode", () => {
  it("starts and stops invite mode", async () => {
    const { wrapper, ui } = mountApp({ state: seatedGame(), me: "p1" });
    await press(wrapper, "Enter");
    expect(ui.isInviting).toBe(true);
    await press(wrapper, "Enter");
    expect(ui.isInviting).toBe(false);
  });

  it("ends on Escape, and on a click elsewhere but not on the invite buttons", async () => {
    const { wrapper, ui } = mountApp({ state: seatedGame(), me: "p1" });
    await press(wrapper, "Enter");
    await press(wrapper, "Escape");
    expect(ui.isInviting).toBe(false);

    await press(wrapper, "Enter");
    const keep = addToApp(wrapper, "<button data-invite-keep>x</button>");
    keep.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(ui.isInviting).toBe(true);
    const elsewhere = addToApp(wrapper, "<p>elsewhere</p>");
    elsewhere.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    expect(ui.isInviting).toBe(false);
  });

  it("is ignored for spectators; at night players may invite only a storyteller (#132)", async () => {
    const spectator = mountApp({ state: seatedGame(), me: "spec" });
    await press(spectator.wrapper, "Enter");
    expect(spectator.ui.isInviting).toBe(false);

    const night = run(seatedGame(), [
      "st",
      { type: "setPhase", time: "night" },
    ]);
    const player = mountApp({ state: night, me: "p1" });
    await press(player.wrapper, "Enter");
    expect(player.ui.isInviting).toBe(true);
    // no voice bubbles over the players' tokens (neighbours keep the
    // text DM envelope): only the storyteller's tile
    expect(
      player.wrapper.findAll('[data-test="seat-invite-voice"]'),
    ).toHaveLength(0);

    // storytellers' invites stand at night
    const teller = mountApp({ state: night, me: "st" });
    await press(teller.wrapper, "Enter");
    expect(teller.ui.isInviting).toBe(true);
  });

  it("at nightfall a player's bubbles go, leaving only the storyteller to invite", async () => {
    const { wrapper, ui, client } = mountApp({ state: seatedGame(), me: "p1" });
    // the town square loads on demand
    await vi.waitFor(() =>
      expect(wrapper.findComponent(Player).exists()).toBe(true),
    );
    await press(wrapper, "Enter");
    expect(ui.isInviting).toBe(true);
    expect(
      wrapper.findAll('[data-test="seat-invite-voice"]').length,
    ).toBeGreaterThan(0);
    client.act(as("st"), { type: "setPhase", time: "night" });
    await flush();
    expect(ui.isInviting).toBe(true);
    expect(wrapper.findAll('[data-test="seat-invite-voice"]')).toHaveLength(0);
  });

  it("is ignored while typing in a field", async () => {
    const { wrapper, ui } = mountApp({ state: seatedGame(), me: "p1" });
    for (const html of [
      "<input />",
      "<textarea></textarea>",
      "<select></select>",
      '<div contenteditable="true"></div>',
      '<div contenteditable="true"><span>x</span></div>',
    ]) {
      const field = addToApp(wrapper, html);
      await press(wrapper, "Enter", {}, field.firstElementChild ?? field);
      expect(ui.isInviting, html).toBe(false);
    }
  });

  it("is ignored with a modifier key", async () => {
    const { wrapper, ui } = mountApp({ state: seatedGame(), me: "p1" });
    for (const init of [
      { ctrlKey: true },
      { metaKey: true },
      { altKey: true },
      { shiftKey: true },
    ]) {
      await press(wrapper, "Enter", init);
      expect(ui.isInviting).toBe(false);
    }
  });

  it("is ignored while a modal is open", async () => {
    const { wrapper, ui } = mountApp({ state: seatedGame(), me: "p1" });
    ui.toggleModal("reference");
    await press(wrapper, "Enter");
    expect(ui.isInviting).toBe(false);
  });

  it("is ignored on a button, which Enter presses itself", async () => {
    const { wrapper, ui } = mountApp({ state: seatedGame(), me: "p1" });
    const button = addToApp(wrapper, "<button>x</button>");
    await press(wrapper, "Enter", {}, button);
    expect(ui.isInviting).toBe(false);
  });
});

describe("Backspace: leave the chat", () => {
  const inChat = () =>
    run(
      seatedGame(),
      ["p1", { type: "startConversation", with: ["p2"] }],
      ["p2", { type: "respondToInvite", invite: "i6", accept: true }],
    );

  it("leaves your private chat for the town square", async () => {
    const { wrapper, client } = mountApp({ state: inChat(), me: "p1" });
    await press(wrapper, "Backspace");
    // p2 stays in it (#188); p1 is back in the square
    expect(client.view.value.conversations.byId.c5.members).toEqual(["p2"]);
  });

  it("leaves a public room", async () => {
    const state = run(seatedGame(), [
      "p1",
      { type: "enterRoom", room: "tower" },
    ]);
    const { wrapper, client } = mountApp({ state, me: "p1" });
    await press(wrapper, "Backspace");
    expect(client.view.value.roomOccupants).toEqual({});
  });

  it("does nothing in the town square", async () => {
    const { wrapper, client } = mountApp({ state: seatedGame(), me: "p1" });
    const act = vi.spyOn(client, "act");
    await press(wrapper, "Backspace");
    expect(act).not.toHaveBeenCalled();
  });

  it("is ignored while typing, with a modifier, or in a modal", async () => {
    const { wrapper, client, ui } = mountApp({ state: inChat(), me: "p1" });
    const input = addToApp(wrapper, "<input />");
    await press(wrapper, "Backspace", {}, input);
    await press(wrapper, "Backspace", { metaKey: true });
    await press(wrapper, "Backspace", { shiftKey: true });
    ui.toggleModal("reference");
    await press(wrapper, "Backspace");
    expect(Object.keys(client.view.value.conversations.byId)).toEqual(["c5"]);
  });
});

describe("Space: raise your hand (#166)", () => {
  it("raises the hand from the app, but not while typing in a field", async () => {
    const { wrapper, client } = mountApp({ state: seatedGame(), me: "p2" });
    // a field with no @keyup.stop of its own: the guard is App's
    const input = addToApp(wrapper, "<input />");
    await press(wrapper, " ", {}, input);
    expect(client.view.value.public.seatsById.s2.handRaised).toBe(false);
    await press(wrapper, " ");
    expect(client.view.value.public.seatsById.s2.handRaised).toBe(true);
  });
});

describe("shortcut guards", () => {
  it("sees what is a field", () => {
    const field = document.createElement("input");
    const plain = document.createElement("div");
    const off = document.createElement("div");
    off.setAttribute("contenteditable", "false");
    expect(isTyping(field)).toBe(true);
    expect(isTyping(plain)).toBe(false);
    expect(isTyping(off)).toBe(false);
    expect(isTyping(null)).toBe(false);
  });

  it("blocks a modifier, typing and a modal", () => {
    const modals = { reference: false };
    const target = document.createElement("div");
    expect(shortcutBlocked({ key: "Enter", target }, modals)).toBe(false);
    expect(
      shortcutBlocked({ key: "Enter", target, ctrlKey: true }, modals),
    ).toBe(true);
    expect(
      shortcutBlocked(
        { key: "Enter", target: document.createElement("input") },
        modals,
      ),
    ).toBe(true);
    expect(shortcutBlocked({ key: "Enter", target }, { reference: true })).toBe(
      true,
    );
  });
});
