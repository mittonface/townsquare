import { describe, expect, it } from "vitest";
import { view } from "../../../engine/index.ts";
import type { GameState } from "../../../engine/index.ts";
import { WRAITH_MODES } from "../../../engine/wraith.ts";
import {
  caughtWakes,
  keptWraithLog,
  myWraithMode,
  rememberWraithLog,
  seatIsWraith,
  seatWraithMode,
  WRAITH_MODE_CHOICES,
  WRAITH_VOICE_CHOICES,
  newPullSuggestions,
  wraithCatchChance,
  wraithChatNotes,
  wraithChoices,
  wraithHears,
  wraithLog,
  wraithModeWords,
  wraithNote,
  wraithStyle,
} from "../../../src/game/wraith.ts";
import { as, must, seatedGame } from "../../engine/fixtures.ts";

const st = as("st");

/**
 * Alice (p1) is the Wraith at night with the catch chance at 100%: she
 * peeks at Bob's wake, then watches Cara's with open eyes, and Cara
 * answers.
 */
function game(): GameState {
  let s = must(seatedGame(), st, {
    type: "assignRole",
    seat: "s1",
    roleId: "wraith",
  });
  s = must(s, st, { type: "setPhase", time: "night" });
  s = must(s, st, { type: "setWraithCatchChance", chance: 100 });
  s = must(s, as("p1"), { type: "setWraithMode", mode: "peek" });
  s = must(s, st, {
    type: "sendWake",
    seats: ["s2"],
    message: [{ kind: "card", card: "useAbility" }],
    seed: 1,
  });
  s = must(s, as("p1"), { type: "setWraithMode", mode: "open" });
  s = must(s, st, {
    type: "sendWake",
    seats: ["s3"],
    message: [{ kind: "text", text: "You learn a 2" }],
    seed: 1,
  });
  return must(s, as("p3"), {
    type: "answerWake",
    id: s.wakes[1].id,
    answer: [{ kind: "reply", reply: "gotIt" }],
  });
}

describe("the Wraith in the app (#354)", () => {
  it("offers the engine's three modes", () => {
    expect(WRAITH_MODE_CHOICES.map((c) => c.mode)).toEqual([...WRAITH_MODES]);
  });

  it("gives only the Wraith its eyes", () => {
    const s = game();
    expect(myWraithMode(view(s, "p1"))).toBe("open");
    for (const viewer of ["st", "p2", "p3", "spec"]) {
      expect(myWraithMode(view(s, viewer))).toBeNull();
    }
  });

  it("logs what the Wraith saw: who, and what with open eyes", () => {
    const log = wraithLog(view(game(), "p1"));
    expect(log.map((e) => [e.kind, e.text, e.chips.length])).toEqual([
      ["woken", "Night 1: Bob was woken", 0],
      ["woken", "Night 1: Cara was woken", 1],
      ["answered", "Cara answered", 1],
    ]);
    for (const viewer of ["st", "p2", "p3", "spec"]) {
      expect(wraithLog(view(game(), viewer))).toEqual([]);
    }
  });

  it("tells only the caught player", () => {
    const s = game();
    expect(caughtWakes(view(s, "p3"))).toEqual([`${s.wakes[1].id}:p3`]);
    // a peek rolls nothing
    expect(caughtWakes(view(s, "p2"))).toEqual([]);
    expect(caughtWakes(view(s, "p1"))).toEqual([]);
  });

  it("shows storytellers the Wraith's eyes, the chance and each roll", () => {
    const s = game();
    const v = view(s, "st");
    expect(seatIsWraith(v, "s1")).toBe(true);
    expect(seatIsWraith(v, "s2")).toBe(false);
    expect(seatIsWraith(view(s, "p1"), "s1")).toBe(false);
    expect(wraithCatchChance(v)).toBe(100);
    expect(wraithCatchChance(view(s, "p1"))).toBeNull();
    expect(seatWraithMode(v, "s1")).toBe("open");
    expect(wraithNote(v, v.wakes[0])).toBe("Alice (Wraith) peeked");
    expect(wraithNote(v, v.wakes[1])).toMatch(
      /^Alice \(Wraith\) watched: rolled \d+ against 100%, caught$/,
    );
    expect(wraithNote(view(s, "p3"), v.wakes[1])).toBeNull();
  });

  it("keeps the Wraith's Log on this client when the night log is cleared", () => {
    let s = game();
    s = must(s, as("p1"), { type: "setWraithMode", mode: "closed" });
    rememberWraithLog(view(s, "p1"));
    const seen = keptWraithLog(view(s, "p1"));
    expect(seen).toHaveLength(3);
    s = must(s, st, { type: "clearWakes" });
    expect(wraithLog(view(s, "p1"))).toEqual([]);
    rememberWraithLog(view(s, "p1"));
    expect(keptWraithLog(view(s, "p1"))).toEqual(seen);
    // another viewer, or a new game, starts over
    expect(keptWraithLog(view(s, "p2"))).toEqual([]);
    s = must(s, st, { type: "resetGame" });
    expect(keptWraithLog(view(s, "p1"))).toEqual([]);
  });
});

/**
 * The Wraith in voice (#395): Alice (p1) listens in hidden; the storyteller
 * wakes Bob (good, 100%: caught) into a chat, and Cara is evil.
 */
function voiceGame(): { s: GameState; chat: string } {
  let s = must(seatedGame(), st, {
    type: "assignRole",
    seat: "s1",
    roleId: "wraith",
  });
  s = must(s, st, { type: "assignRole", seat: "s3", roleId: "imp" });
  s = must(s, st, { type: "setWraithStyle", style: "voice" });
  s = must(s, st, { type: "setWraithCatchChance", chance: 100 });
  s = must(s, st, { type: "setPhase", time: "night" });
  s = must(s, as("p1"), { type: "setWraithMode", mode: "peek" });
  s = must(s, st, { type: "startConversation", with: ["p2"], seed: 3 });
  const invite = s.conversations.invites[0];
  s = must(s, as("p2"), {
    type: "respondToInvite",
    invite: invite.id,
    accept: true,
  });
  return { s, chat: invite.conversation };
}

describe("the Wraith in voice in the app (#395)", () => {
  it("offers the same three modes, as listening in", () => {
    const { s } = voiceGame();
    expect(WRAITH_VOICE_CHOICES.map((c) => c.mode)).toEqual([...WRAITH_MODES]);
    expect(wraithChoices(view(s, "p1"))).toBe(WRAITH_VOICE_CHOICES);
    expect(myWraithMode(view(s, "p1"))).toBe("peek");
    expect(wraithModeWords("peek", "voice")).toBe("Listening hidden");
    expect(seatWraithMode(view(s, "st"), "s1")).toBe("peek");
    expect(wraithStyle(view(s, "st"))).toBe("voice");
    expect(wraithStyle(view(s, "p1"))).toBeNull();
  });

  it("tells the storyteller the roll and offers the pull-in; nobody else", () => {
    const { s, chat } = voiceGame();
    const [note] = wraithChatNotes(view(s, "st"), chat);
    expect(note).toMatchObject({
      wraith: "p1",
      who: "Alice (Wraith)",
      status: "listening hidden",
      suggest: true,
      canPull: true,
    });
    expect(note.lines[0]).toMatch(/^Bob: rolled \d+ against 100%, caught/);
    for (const who of ["p1", "p2", "p3", "spec"]) {
      expect(wraithChatNotes(view(s, who), chat)).toEqual([]);
    }
  });

  it("suggests pulling it in with an evil player, no roll", () => {
    const { s, chat } = voiceGame();
    const before = view(s, "st");
    const next = must(s, st, {
      type: "inviteToConversation",
      conversation: chat,
      with: ["p3"],
    });
    expect(newPullSuggestions(before, view(next, "st"))).toEqual([
      "Wraith: Cara is evil: pull the Wraith in (Chats panel).",
    ]);
    expect(newPullSuggestions(view(s, "p2"), view(next, "p2"))).toEqual([]);
  });

  it("tells the Wraith which chat it hears, and only the Wraith", () => {
    const { s, chat } = voiceGame();
    expect(wraithHears(view(s, "p1"), chat)).toBe(true);
    expect(wraithHears(view(s, "p2"), chat)).toBe(false);
    expect(wraithHears(view(s, "p3"), chat)).toBe(false);
    const pulled = must(s, st, {
      type: "pullInWraith",
      conversation: chat,
      wraith: "p1",
    });
    expect(wraithHears(view(pulled, "p1"), chat)).toBe(false);
    expect(wraithChatNotes(view(pulled, "st"), chat)[0]).toMatchObject({
      status: "pulled in",
      canPull: false,
      suggest: false,
    });
  });
});
