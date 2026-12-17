import { describe, expect, it } from "vitest";
import { view } from "../../../engine/index.ts";
import { LocalGameClient } from "@/game/localClient";
import {
  canPostIn,
  chatThreads,
  messageTo,
  neighbourDmsBySeatedPlayer,
  neighbourTargets,
  useChat,
} from "@/game/chat";
import { as, must, seatedGame } from "../../helpers/game.ts";

// seatedGame(): p1, p2, p3 in s1..s3, s4 empty; spectator "spec".
function chatted() {
  let s = seatedGame();
  s = must(s, as("p2"), {
    type: "sendMessage",
    channel: "public",
    text: "hello",
  });
  s = must(s, as("p2"), {
    type: "sendMessage",
    channel: "neighbour",
    to: "p1",
    text: "psst",
  });
  s = must(s, as("spec"), {
    type: "sendMessage",
    channel: "spectators",
    text: "hi",
  });
  return s;
}

describe("chat helpers", () => {
  it("lists the viewer's threads in panel order", () => {
    const s = chatted();
    expect(chatThreads(view(s, "p1")).map((t) => t.id)).toEqual([
      "public",
      "dm:p1:p2",
    ]);
    expect(chatThreads(view(s, "st")).map((t) => t.id)).toEqual([
      "public",
      "dm:p1:p2",
      "spectators",
    ]);
  });

  it("knows who may message whom as a neighbour now", () => {
    const v = view(seatedGame(), "p1");
    expect(neighbourTargets(v)).toEqual(["p2"]);
    expect(neighbourTargets(v, "p2")).toEqual(["p1", "p3"]);
    expect(neighbourDmsBySeatedPlayer(v)).toEqual({
      p1: ["p2"],
      p2: ["p1", "p3"],
      p3: ["p2"],
    });
    expect(neighbourTargets(view(seatedGame(), "st"))).toEqual([]);
  });

  it("says who may post where, and builds the command", () => {
    let s = chatted();
    const dm = s.chat["dm:p1:p2"];
    expect(canPostIn(view(s, "p1"), dm)).toBe(true);
    expect(canPostIn(view(s, "st"), dm)).toBe(false);
    expect(canPostIn(view(s, "spec"), s.chat.public)).toBe(false);
    expect(messageTo(view(s, "p1"), dm, "x")).toEqual({
      type: "sendMessage",
      channel: "neighbour",
      to: "p2",
      text: "x",
    });
    expect(
      messageTo(
        view(s, "st"),
        { channel: "storyteller", players: ["p3"] },
        "x",
      ),
    ).toMatchObject({ to: "p3" });
    // no longer neighbours: the thread stays, posting doesn't
    s = must(s, as("st"), { type: "moveSeat", seat: "s1", toIndex: 2 });
    expect(canPostIn(view(s, "p1"), s.chat["dm:p1:p2"])).toBe(false);
  });
});

describe("useChat", () => {
  it("tracks unread messages and sends through the engine", async () => {
    const client = new LocalGameClient({
      storage: null,
      state: chatted(),
      me: "p1",
    });
    const chat = useChat(client);
    expect(chat.threads.value.map((t) => [t.id, t.unread])).toEqual([
      ["public", 1],
      ["dm:p1:p2", 1],
    ]);
    expect(chat.unreadTotal.value).toBe(2);
    chat.markRead("public");
    expect(chat.unreadTotal.value).toBe(1);

    expect(await chat.send("neighbour", "back", "p2")).toEqual({ ok: true });
    // your own messages are never unread
    expect(chat.threads.value[1]).toMatchObject({ unread: 1, canPost: true });
    expect(
      await chat.sendTo({ channel: "storyteller", players: [] }, "hi"),
    ).toEqual({ ok: true });
    expect(chat.threads.value.map((t) => t.id)).toContain("st:p1");

    const refused = await chat.send("spectators", "let me in");
    expect(refused.ok).toBe(false);
    expect(chat.neighbours.value).toEqual(["p2"]);
    client.dispose();
  });
});
