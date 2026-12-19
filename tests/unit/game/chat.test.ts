import { describe, expect, it } from "vitest";
import { reactive } from "vue";
import { view } from "../../../engine/index.ts";
import {
  canMessageSomeone,
  canPostIn,
  chatThreads,
  messageTo,
  neighbourTargets,
  chatPanelThreads,
  lastReadKey,
  markThreadRead,
  type LastRead,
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

// the panel's one thread model (#169): chatPanelThreads, with last-read
// positions kept in the UI store by markThreadRead
describe("unread messages", () => {
  it("counts others' messages after the last read, never your own", () => {
    const lastRead: LastRead = {};
    const v = view(chatted(), "p1");
    const unread = () =>
      chatPanelThreads(v, lastRead)
        .filter((t) => t.messages.length)
        .map((t) => [t.id, t.unread]);
    expect(unread()).toEqual([
      ["public", 1],
      ["dm:p1:p2", 1],
    ]);
    markThreadRead(v, lastRead, "public");
    expect(unread()).toEqual([
      ["public", 0],
      ["dm:p1:p2", 1],
    ]);
    // a thread the viewer can't read changes nothing
    markThreadRead(v, lastRead, "spectators");
    expect(Object.keys(lastRead)).toEqual([lastReadKey(1, "public")]);
  });

  it("keeps last-read positions per game, so a new game's messages are unread", () => {
    let s = seatedGame();
    for (const text of ["1", "2", "3"]) {
      s = must(s, as("p2"), { type: "sendMessage", channel: "public", text });
    }
    const lastRead: LastRead = reactive({});
    markThreadRead(view(s, "st"), lastRead, "public");
    expect(lastRead).toEqual({ [lastReadKey(1, "public")]: 3 });
    // the next game: public starts again at n = 1
    s = must(s, as("st"), { type: "resetGame" });
    s = must(s, as("p2"), {
      type: "sendMessage",
      channel: "public",
      text: "hi",
    });
    const next = chatPanelThreads(view(s, "st"), lastRead);
    // game 1's position (3) doesn't hide game 2's first message
    expect(next.find((t) => t.id === "public")?.unread).toBe(1);
  });
});

describe("canMessageSomeone (Enter's envelope, #309)", () => {
  it("holds for a player's neighbours and a storyteller's players, day or night", () => {
    const night = must(seatedGame(), as("st"), {
      type: "setPhase",
      time: "night",
    });
    for (const state of [seatedGame(), night]) {
      expect(canMessageSomeone(view(state, "p1"))).toBe(true);
      expect(canMessageSomeone(view(state, "st"))).toBe(true);
      expect(canMessageSomeone(view(state, "spec"))).toBe(false);
    }
  });
});
