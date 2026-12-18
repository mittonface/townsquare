import { describe, expect, it, vi } from "vitest";
import { shallowRef } from "vue";
import { view } from "../../../engine/index.ts";
import type { GameView } from "../../../engine/index.ts";
import { recallNotice, RECALL_MESSAGE, someoneAway } from "@/game/recall.ts";
import { as, must, seatedGame } from "../../helpers/game.ts";

// Recall to Town Square (#244), in the browser: the message, and whether the
// storyteller's row has anyone to recall.

/** p1 in a chat with the storyteller (c5). */
const chatting = () => {
  let s = must(seatedGame(), as("st"), {
    type: "startConversation",
    with: ["p1"],
  });
  s = must(s, as("p1"), {
    type: "respondToInvite",
    invite: "i6",
    accept: true,
  });
  return s;
};

const flush = () => new Promise((r) => setTimeout(r));

const setup = (v: GameView, answer: boolean) => {
  const send = vi.fn().mockResolvedValue({ ok: true });
  const confirm = vi.fn().mockResolvedValue(answer);
  const game = { view: shallowRef(v), send };
  return { send, confirm, handle: recallNotice(game, { confirm }) };
};

const recall = { type: "notify", to: "p1", reason: "recall" } as const;

describe("recallNotice", () => {
  it("asks to go back, and goes if yes", async () => {
    const { send, confirm, handle } = setup(view(chatting(), "p1"), true);
    handle(recall);
    await flush();
    expect(confirm).toHaveBeenCalledWith(RECALL_MESSAGE);
    expect(send).toHaveBeenCalledWith({ type: "leaveConversation" });
  });

  it("stays put if no", async () => {
    const { send, handle } = setup(view(chatting(), "p1"), false);
    handle(recall);
    await flush();
    expect(send).not.toHaveBeenCalled();
  });

  it("doesn't send if the viewer is back already", async () => {
    const { send, handle } = setup(view(seatedGame(), "p1"), true);
    handle(recall);
    await flush();
    expect(send).not.toHaveBeenCalled();
  });

  it("asks once at a time, and ignores other notifications", async () => {
    const { confirm, handle } = setup(view(chatting(), "p1"), false);
    handle({ type: "notify", to: "p1", reason: "characterSent" });
    expect(confirm).not.toHaveBeenCalled();
    handle(recall);
    handle(recall);
    expect(confirm).toHaveBeenCalledOnce();
    await flush();
    handle(recall);
    expect(confirm).toHaveBeenCalledTimes(2);
  });
});

describe("someoneAway", () => {
  it("sees a chat, a public room and a listening spectator", () => {
    expect(someoneAway(view(seatedGame(), "st"))).toBe(false);
    expect(someoneAway(view(chatting(), "st"))).toBe(true);
    const room = must(seatedGame(), as("p2"), {
      type: "enterRoom",
      room: "tower",
    });
    expect(someoneAway(view(room, "st"))).toBe(true);
    // the storyteller waits alone in c5 (p1 hasn't answered); then a
    // spectator listens in
    const waiting = must(seatedGame(), as("st"), {
      type: "startConversation",
      with: ["p1"],
    });
    expect(someoneAway(view(waiting, "st"))).toBe(false);
    const listened = must(waiting, as("spec"), {
      type: "enterConversation",
      conversation: "c5",
    });
    expect(someoneAway(view(listened, "st"))).toBe(true);
  });

  it("doesn't count the storyteller themself", () => {
    const alone = must(seatedGame(), as("st"), {
      type: "enterRoom",
      room: "tower",
    });
    expect(someoneAway(view(alone, "st"))).toBe(false);
  });
});
