import { describe, it, expect } from "vitest";
import { apply, checkInvariants, view } from "../../engine/index.ts";
import type { Actor, Command, GameState } from "../../engine/index.ts";
import { ruleActive } from "../../engine/characterRules.ts";
import { locationOf } from "../../engine/state.ts";
import { as, must, refused, run, seat, seatedGame } from "./fixtures.ts";

const st = as("st");

/** Apply steps, checking the invariants after each (run(), from a state). */
const steps = (state: GameState, ...list: [Actor, Command][]) =>
  run(state, ...list);

/** The id of the pending invite to `to`. */
const inviteTo = (state: GameState, to: string) => {
  const found = state.conversations.invites.find((i) => i.to === to);
  if (!found) throw new Error(`no invite to ${to}`);
  return found.id;
};

/** `a` starts a conversation with `b`, who accepts. */
const talk = (state: GameState, a: string, b: string) => {
  const started = must(state, as(a), { type: "startConversation", with: [b] });
  return steps(started, [
    as(b),
    { type: "respondToInvite", invite: inviteTo(started, b), accept: true },
  ]);
};

/** seatedGame with the Matron assigned to the empty seat s4 (a Traveller). */
const withMatron = (state = seatedGame()) =>
  steps(state, [
    st,
    { type: "assignRole", seat: seat(state, 3), roleId: "matron" },
  ]);

describe("character rules (#349): the Matron", () => {
  it("turns on when a Matron is in play, for everyone to see", () => {
    const before = seatedGame();
    expect(before.public.characterRules).toEqual({});
    const state = withMatron(before);
    expect(state.public.characterRules).toEqual({ matron: true });
    expect(ruleActive(state, "matron")).toBe(true);
    for (const viewer of ["st", "p1", "spec", null]) {
      expect(ruleActive(view(state, viewer), "matron")).toBe(true);
    }
  });

  it("stops players starting, inviting to, or asking to join a private chat with each other", () => {
    const state = withMatron();
    refused(state, as("p1"), { type: "startConversation", with: ["p2"] });
    refused(state, as("p1"), {
      type: "startConversation",
      with: ["st", "p2"],
    });
    // a storyteller pulls players aside, and a player can call one
    const withST = talk(state, "st", "p1");
    refused(withST, as("p1"), {
      type: "inviteToConversation",
      conversation: locationOf(withST, "p1")!,
      with: ["p2"],
    });
    refused(withST, as("p2"), {
      type: "requestToJoin",
      conversation: locationOf(withST, "p1")!,
    });
    const called = talk(state, "p2", "st");
    expect(locationOf(called, "p2")).toBe(locationOf(called, "st"));
  });

  it("lets a storyteller talk privately with several players at once", () => {
    const state = withMatron();
    const started = must(state, st, {
      type: "startConversation",
      with: ["p1", "p2"],
    });
    const both = steps(
      started,
      [
        as("p1"),
        {
          type: "respondToInvite",
          invite: inviteTo(started, "p1"),
          accept: true,
        },
      ],
      [
        as("p2"),
        {
          type: "respondToInvite",
          invite: inviteTo(started, "p2"),
          accept: true,
        },
      ],
    );
    const c = locationOf(both, "st")!;
    expect(both.conversations.byId[c].members.sort()).toEqual(
      ["p1", "p2", "st"].sort(),
    );
    // once the storyteller leaves, the players can't stay on their own
    const left = steps(both, [st, { type: "leaveConversation" }]);
    expect(left.conversations.byId).toEqual({});
    expect(locationOf(left, "p1")).toBeNull();
    expect(locationOf(left, "p2")).toBeNull();
  });

  it("ends player-only private chats when it turns on, and leaves the storyteller's alone", () => {
    let state = talk(seatedGame(), "p1", "p2");
    state = talk(state, "st", "p3");
    // a pending invite between players, and a request to join
    const pending = must(state, as("p1"), {
      type: "inviteToConversation",
      conversation: locationOf(state, "p1")!,
      with: ["st"],
    });
    expect(pending.conversations.invites).toHaveLength(1);
    const result = apply(pending, st, {
      type: "assignRole",
      seat: seat(pending, 3),
      roleId: "matron",
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const after = result.state;
    expect(checkInvariants(after)).toEqual([]);
    expect(locationOf(after, "p1")).toBeNull();
    expect(locationOf(after, "p2")).toBeNull();
    expect(locationOf(after, "p3")).toBe(locationOf(after, "st"));
    expect(after.conversations.invites).toEqual([]);
    // the voice layer hears about it
    expect(result.effects.map((e) => e.type)).toContain("conversationsChanged");
  });

  it("retires the listener id of a spectator whose chat it ended, in the same update", () => {
    let state = talk(seatedGame(), "p1", "p2");
    const c = locationOf(state, "p1")!;
    state = steps(
      state,
      [as("spec"), { type: "enterConversation", conversation: c }],
      [
        { kind: "system" },
        {
          type: "assignListener",
          member: "spec",
          listener: "listener:ABCDEFGH",
        },
      ],
    );
    expect(state.voiceListeners).toEqual([
      { id: "listener:ABCDEFGH", member: "spec", at: c },
    ]);
    const after = withMatron(state); // run() checks the invariants
    expect(locationOf(after, "spec")).toBeNull();
    expect(after.voiceListeners).toEqual([
      { id: "listener:ABCDEFGH", member: null, at: c },
    ]);
  });

  it("drops invites between players in a storyteller's chat", () => {
    const state = talk(seatedGame(), "st", "p1");
    const c = locationOf(state, "p1")!;
    const invited = must(state, as("p1"), {
      type: "inviteToConversation",
      conversation: c,
      with: ["p2"],
    });
    const asked = must(invited, as("p3"), {
      type: "requestToJoin",
      conversation: c,
    });
    const after = withMatron(asked);
    expect(after.conversations.invites).toEqual([]);
    expect(after.conversations.joinRequests).toEqual([]);
    expect(after.conversations.byId[c].members).toEqual(["st", "p1"]);
  });

  it("is switched off and on again by a storyteller, from the Matron's token", () => {
    const state = withMatron();
    for (const p of ["p1", "spec"]) {
      refused(state, as(p), {
        type: "setCharacterRule",
        rule: "matron",
        on: false,
      });
    }
    const off = steps(state, [
      st,
      { type: "setCharacterRule", rule: "matron", on: false },
    ]);
    expect(off.public.characterRules).toEqual({ matron: false });
    const chatting = talk(off, "p1", "p2");
    expect(locationOf(chatting, "p1")).toBe(locationOf(chatting, "p2"));
    const on = steps(chatting, [
      st,
      { type: "setCharacterRule", rule: "matron", on: true },
    ]);
    expect(locationOf(on, "p1")).toBeNull();
    expect(on.conversations.byId).toEqual({});
  });

  it("can't be switched while no Matron is in play", () => {
    expect(
      refused(seatedGame(), st, {
        type: "setCharacterRule",
        rule: "matron",
        on: true,
      }),
    ).toBe("the Matron isn't in play");
  });

  it("stays on while the Matron is dead, until a storyteller switches it off", () => {
    const state = withMatron();
    const dead = steps(state, [
      st,
      { type: "setDead", seat: seat(state, 3), isDead: true },
    ]);
    expect(ruleActive(dead, "matron")).toBe(true);
    const off = steps(dead, [
      st,
      { type: "setCharacterRule", rule: "matron", on: false },
    ]);
    expect(ruleActive(off, "matron")).toBe(false);
  });

  it("ends when the Matron leaves play, and starts on again when one comes back", () => {
    const state = steps(withMatron(), [
      st,
      { type: "setCharacterRule", rule: "matron", on: false },
    ]);
    const s4 = seat(state, 3);
    const gone: Command[] = [
      { type: "removeSeat", seat: s4, unseat: true },
      { type: "assignRole", seat: s4, roleId: "chef" },
      { type: "clearRoles" },
      { type: "resetGame" },
    ];
    for (const command of gone) {
      const after = steps(state, [st, command]);
      expect(after.public.characterRules).toEqual({});
      expect(ruleActive(after, "matron")).toBe(false);
      expect(talk(after, "p1", "p2").conversations.byId).not.toEqual({});
    }
    const again = withMatron(
      steps(state, [st, { type: "assignRole", seat: s4, roleId: "chef" }]),
    );
    expect(again.public.characterRules).toEqual({ matron: true });
  });

  it("leaves neighbour messages and the public chat open", () => {
    const state = withMatron();
    steps(
      state,
      [
        as("p1"),
        { type: "sendMessage", channel: "neighbour", to: "p2", text: "hi" },
      ],
      [as("p1"), { type: "sendMessage", channel: "public", text: "hello" }],
      [as("p1"), { type: "sendMessage", channel: "storyteller", text: "psst" }],
    );
  });

  it("leaves public rooms open by day", () => {
    const state = steps(
      withMatron(),
      [as("p1"), { type: "enterRoom", room: "tower" }],
      [as("p2"), { type: "enterRoom", room: "tower" }],
    );
    expect(state.roomOccupants).toEqual({ p1: "tower", p2: "tower" });
  });
});

describe("character rules never reveal who is with the storyteller (#349)", () => {
  it("at night under the Matron, a player can't tell which player the storyteller is with", () => {
    const night = steps(withMatron(), [
      st,
      { type: "setPhase", time: "night" },
    ]);
    const one = talk(night, "st", "p1");
    const two = talk(night, "st", "p2");
    expect({ ...view(one, "p3"), version: 0 }).toEqual({
      ...view(two, "p3"),
      version: 0,
    });
  });

  it("by day, the rule ending players' chats tells a player nothing about the storyteller's", () => {
    // p1 with the storyteller, or not: switching the Matron on or off
    // changes the same things in p3's view either way
    const base = talk(seatedGame(), "p1", "p2");
    const quiet = withMatron(base);
    const busy = withMatron(talk(base, "st", "p3"));
    expect(locationOf(quiet, "p1")).toBeNull();
    expect(locationOf(busy, "p1")).toBeNull();
    // the storyteller's chat with p3 is untouched and no rule names it
    expect(locationOf(busy, "p3")).toBe(locationOf(busy, "st"));
    expect(busy.public.characterRules).toEqual(quiet.public.characterRules);
  });

  it("a storyteller waiting alone, or a player waiting for one, isn't ended by the rule", () => {
    const state = withMatron();
    const waiting = must(state, as("p1"), {
      type: "startConversation",
      with: ["st"],
    });
    expect(locationOf(waiting, "p1")).not.toBeNull();
    const stWaiting = must(state, st, {
      type: "startConversation",
      with: ["p2"],
    });
    expect(locationOf(stWaiting, "st")).not.toBeNull();
  });
});
