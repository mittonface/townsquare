import { describe, expect, it } from "vitest";
import {
  apply,
  chatNeighbours,
  cleanChatText,
  checkInvariants,
  isAllowed,
  MAX_THREAD_MESSAGES,
  normalizeState,
  view,
} from "../../engine/index.ts";
import type {
  Actor,
  ChatChannel,
  Command,
  GameState,
} from "../../engine/index.ts";
import { as, must, seatedGame, SYSTEM } from "./fixtures.ts";
import { ACTORS, type ActorName } from "./matrix/shared.ts";

// seatedGame(): p1, p2 and p3 sit in s1, s2 and s3; s4 is empty (labelled
// "Dan"). Around the circle: s1 - s2 - s3 - s4 - s1, so p1's neighbours are
// p2 and the empty s4, and p1 and p3 are not neighbours.

const send = (channel: ChatChannel, text: string, to?: string): Command => ({
  type: "sendMessage",
  channel,
  ...(to === undefined ? {} : { to }),
  text,
});

const refuse = (state: GameState, actor: Actor, command: Command) => {
  const result = apply(state, actor, command);
  expect(result.ok, command.type).toBe(false);
  return result.ok ? "" : result.error;
};

const chain = (state: GameState, steps: [Actor, Command][]) =>
  steps.reduce((s, [actor, command]) => {
    const next = must(s, actor, command);
    expect(checkInvariants(next)).toEqual([]);
    return next;
  }, state);

const texts = (state: GameState, thread: string) =>
  state.chat[thread]?.messages.map((m) => m.text);

describe("chat: who may post in each channel", () => {
  const state = seatedGame();
  const expected: Record<ChatChannel, ActorName[]> = {
    public: ["storyteller", "ownSeatPlayer", "otherPlayer"],
    neighbour: ["ownSeatPlayer", "otherPlayer"],
    storyteller: ["storyteller", "ownSeatPlayer", "otherPlayer"],
    spectators: ["storyteller", "spectator"],
  };
  for (const [channel, allowed] of Object.entries(expected)) {
    for (const name of Object.keys(ACTORS) as ActorName[]) {
      const ok = allowed.includes(name);
      it(`${channel}: ${name} is ${ok ? "allowed" : "refused"}`, () => {
        const command = send(channel as ChatChannel, "hi");
        expect(isAllowed(state, ACTORS[name], command)).toBe(ok);
      });
    }
  }
});

describe("chat: public", () => {
  it("players and storytellers post; everyone reads, spectators included", () => {
    const s = chain(seatedGame(), [
      [as("p1"), send("public", "  morning all \r\n ")],
      [as("st"), send("public", "day one")],
    ]);
    expect(texts(s, "public")).toEqual(["morning all", "day one"]);
    expect(s.chat.public.messages[0]).toMatchObject({
      n: 1,
      from: "p1",
      name: "Alice",
      kind: "player",
      removed: false,
      phase: { time: "day", number: 0 },
    });
    for (const viewer of ["st", "p1", "p2", "p3", "spec", "nobody"]) {
      expect(view(s, viewer).chat.public.messages).toHaveLength(2);
    }
  });

  it("refuses a spectator, a stranger and the host", () => {
    const s = seatedGame();
    for (const actor of [as("spec"), as("nobody"), SYSTEM]) {
      expect(refuse(s, actor, send("public", "hi"))).toMatch(/not allowed/);
    }
  });

  it("is open at night", () => {
    let s = must(seatedGame(), as("st"), { type: "setPhase", time: "night" });
    s = must(s, as("p1"), send("public", "still here"));
    s = must(s, as("p1"), send("neighbour", "psst", "p2"));
    expect(s.chat.public.messages[0].phase.time).toBe("night");
  });

  it("refuses a recipient", () => {
    expect(refuse(seatedGame(), as("p1"), send("public", "x", "p2"))).toMatch(
      /no recipient/,
    );
  });

  it("stores plain text: line breaks kept, control characters dropped, nothing escaped", () => {
    const s = must(
      seatedGame(),
      as("p1"),
      send("public", "<b>a</b>\r\nb\u0007\u0000 &amp;"),
    );
    expect(texts(s, "public")).toEqual(["<b>a</b>\nb &amp;"]);
  });

  it("drops bidi overrides and isolates and zero-width characters", () => {
    const hidden = [
      ...["\u202A", "\u202B", "\u202C", "\u202D", "\u202E"],
      ...["\u2066", "\u2067", "\u2068", "\u2069"],
      ...["\u200B", "\u200C", "\u200D", "\u2060", "\uFEFF"],
    ];
    for (const char of hidden) {
      expect(
        cleanChatText(`a${char}b`),
        char.codePointAt(0)!.toString(16),
      ).toBe("ab");
    }
    const s = must(
      seatedGame(),
      as("p1"),
      send("public", "\uFEFF pay \u202Egnp.exe\u202C \u200B"),
    );
    expect(texts(s, "public")).toEqual(["pay gnp.exe"]);
    // nothing but invisible characters is empty
    refuse(seatedGame(), as("p1"), send("public", hidden.join("")));
  });
});

describe("chat: neighbour DMs", () => {
  it("lists the occupants of the two adjacent seats, not skipping an empty one", () => {
    const s = seatedGame();
    expect(chatNeighbours(s.public, "p1")).toEqual(["p2"]); // s4 is empty
    expect(chatNeighbours(s.public, "p2")).toEqual(["p1", "p3"]);
    expect(chatNeighbours(s.public, "p3")).toEqual(["p2"]);
    expect(chatNeighbours(s.public, "st")).toEqual([]); // no seat
  });

  it("lets a player message a neighbour, living or dead", () => {
    let s = must(seatedGame(), as("st"), {
      type: "setDead",
      seat: "s2",
      isDead: true,
    });
    s = chain(s, [
      [as("p1"), send("neighbour", "hello", "p2")],
      [as("p2"), send("neighbour", "hi", "p1")],
    ]);
    expect(texts(s, "dm:p1:p2")).toEqual(["hello", "hi"]);
    expect(s.chat["dm:p1:p2"].players).toEqual(["p1", "p2"]);
  });

  it("refuses a player who isn't a neighbour, or is across an empty seat", () => {
    const s = seatedGame();
    // p3 sits beyond the empty s4: that side has no partner
    const error = refuse(s, as("p1"), send("neighbour", "x", "p3"));
    expect(error).toMatch(/next to you/);
    // the same answer for a spectator, a storyteller or nobody: no oracle
    for (const to of ["spec", "st", "nobody", "p1"]) {
      expect(refuse(s, as("p1"), send("neighbour", "x", to))).toBe(error);
    }
    expect(refuse(s, as("p1"), send("neighbour", "x"))).toBe(error);
  });

  it("refuses storytellers and spectators, and a player without a seat", () => {
    let s = seatedGame();
    expect(refuse(s, as("st"), send("neighbour", "x", "p1"))).toMatch(
      /not allowed/,
    );
    expect(refuse(s, as("spec"), send("neighbour", "x", "p1"))).toMatch(
      /not allowed/,
    );
    s = must(s, as("p1"), { type: "claimSeat", seat: null });
    refuse(s, as("p1"), send("neighbour", "x", "p2"));
  });

  it("with two seats, the one other seat is the only neighbour", () => {
    const twoSeats = chain(seatedGame(), [
      [as("st"), { type: "removeSeat", seat: "s3", unseat: true }],
      [as("st"), { type: "removeSeat", seat: "s4" }],
    ]);
    expect(twoSeats.public.seats).toEqual(["s1", "s2"]);
    expect(chatNeighbours(twoSeats.public, "p1")).toEqual(["p2"]);
  });

  it("when seats move, the old thread stays readable but needs neighbours to continue", () => {
    let s = must(seatedGame(), as("p1"), send("neighbour", "before", "p2"));
    // p1 moves to the far side: s2 - s3 - s1 - s4, now between p3 and s4
    s = must(s, as("st"), { type: "moveSeat", seat: "s1", toIndex: 2 });
    expect(chatNeighbours(s.public, "p1")).toEqual(["p3"]);
    for (const viewer of ["p1", "p2", "st"]) {
      expect(view(s, viewer).chat["dm:p1:p2"].messages).toHaveLength(1);
    }
    expect(view(s, "p3").chat["dm:p1:p2"]).toBeUndefined();
    refuse(s, as("p1"), send("neighbour", "after", "p2"));
    refuse(s, as("p2"), send("neighbour", "after", "p1"));
    s = must(s, as("p1"), send("neighbour", "new", "p3"));
    expect(Object.keys(view(s, "p1").chat).sort()).toEqual([
      "dm:p1:p2",
      "dm:p1:p3",
    ]);
    // moving back makes them neighbours again: the same thread continues
    s = must(s, as("st"), { type: "moveSeat", seat: "s1", toIndex: 0 });
    s = must(s, as("p2"), send("neighbour", "again", "p1"));
    expect(texts(s, "dm:p1:p2")).toEqual(["before", "again"]);
    expect(s.chat["dm:p1:p2"].messages.map((m) => m.n)).toEqual([1, 2]);
  });

  it("removing an empty seat makes the players beside it neighbours", () => {
    let s = seatedGame();
    refuse(s, as("p1"), send("neighbour", "x", "p3"));
    s = must(s, as("st"), { type: "removeSeat", seat: "s4" });
    s = must(s, as("p1"), send("neighbour", "x", "p3"));
    expect(texts(s, "dm:p1:p3")).toEqual(["x"]);
  });

  it("swapping and adding seats change who is a neighbour", () => {
    let s = must(seatedGame(), as("st"), {
      type: "swapSeats",
      a: "s2",
      b: "s3",
    });
    // s1 (p1) - s2 (p3) - s3 (p2) - s4
    expect(chatNeighbours(s.public, "p1")).toEqual(["p3"]);
    s = must(s, as("st"), { type: "moveSeat", seat: "s4", toIndex: 1 });
    // s1 (p1) - s4 - s2 (p3) - s3 (p2): an empty seat on that side now
    expect(chatNeighbours(s.public, "p1")).toEqual(["p2"]);
    refuse(s, as("p1"), send("neighbour", "x", "p3"));
  });
});

describe("chat: storyteller threads", () => {
  it("a player writes to the storytellers, who answer in the same thread", () => {
    const s = chain(seatedGame(), [
      [as("p1"), send("storyteller", "I'm the chef?")],
      [as("st"), send("storyteller", "yes", "p1")],
    ]);
    expect(texts(s, "st:p1")).toEqual(["I'm the chef?", "yes"]);
    expect(view(s, "p1").chat["st:p1"].messages).toHaveLength(2);
    for (const viewer of ["p2", "spec", "nobody"]) {
      expect(view(s, viewer).chat["st:p1"]).toBeUndefined();
    }
  });

  it("co-storytellers share one thread per player", () => {
    const s = chain(seatedGame(), [
      [as("st"), { type: "requestPromotion", member: "spec" }],
      [as("spec"), { type: "respondToPromotion", request: "r5", accept: true }],
      [as("p1"), send("storyteller", "hello?")],
      [as("spec"), send("storyteller", "co here", "p1")],
      [as("st"), send("storyteller", "and me", "p1")],
    ]);
    expect(texts(s, "st:p1")).toEqual(["hello?", "co here", "and me"]);
    expect(view(s, "st").chat).toEqual(view(s, "spec").chat);
  });

  it("refuses a player naming a recipient, and a storyteller writing to a non-player", () => {
    const s = seatedGame();
    expect(refuse(s, as("p1"), send("storyteller", "x", "p2"))).toMatch(
      /no recipient/,
    );
    for (const to of [undefined, "spec", "st", "nobody"]) {
      expect(refuse(s, as("st"), send("storyteller", "x", to))).toMatch(
        /go to a player/,
      );
    }
    expect(refuse(s, as("spec"), send("storyteller", "x"))).toMatch(
      /not allowed/,
    );
  });
});

describe("chat: spectator room", () => {
  it("spectators and storytellers post and read it; players never see it", () => {
    const s = chain(seatedGame(), [
      [as("spec"), send("spectators", "anyone here?")],
      [as("st"), send("spectators", "yes")],
    ]);
    expect(texts(s, "spectators")).toEqual(["anyone here?", "yes"]);
    expect(view(s, "spec").chat.spectators.messages).toHaveLength(2);
    for (const viewer of ["p1", "p2", "p3", "nobody"]) {
      const v = view(s, viewer);
      expect(v.chat.spectators).toBeUndefined();
      expect(JSON.stringify(v)).not.toContain("anyone here?");
    }
    expect(refuse(s, as("p1"), send("spectators", "x"))).toMatch(/not allowed/);
  });
});

describe("chat: limits", () => {
  it(`keeps the newest ${MAX_THREAD_MESSAGES} messages per thread, numbered on`, () => {
    let s = seatedGame();
    s = must(s, as("p2"), send("storyteller", "mine"));
    for (let i = 1; i <= MAX_THREAD_MESSAGES + 5; i++) {
      s = must(s, as("p1"), send("public", `m${i}`));
    }
    const pub = s.chat.public;
    expect(pub.messages).toHaveLength(MAX_THREAD_MESSAGES);
    expect(pub.messages[0]).toMatchObject({ n: 6, text: "m6" });
    expect(pub.next).toBe(MAX_THREAD_MESSAGES + 6);
    // another thread's cap is its own
    expect(texts(s, "st:p2")).toEqual(["mine"]);
    expect(checkInvariants(s)).toEqual([]);
  });

  it("refuses empty and over-long text", () => {
    const s = seatedGame();
    refuse(s, as("p1"), send("public", "   "));
    refuse(s, as("p1"), send("public", "x".repeat(501)));
    must(s, as("p1"), send("public", ` ${"x".repeat(500)} `));
  });
});

describe("chat: moderation", () => {
  it("a storyteller removes a message, leaving a tombstone", () => {
    let s = chain(seatedGame(), [
      [as("p1"), send("public", "rude")],
      [as("p1"), send("public", "sorry")],
    ]);
    const result = apply(s, as("st"), {
      type: "deleteMessage",
      thread: "public",
      n: 1,
    });
    if (!result.ok) throw new Error(result.error);
    s = result.state;
    expect(s.chat.public.messages[0]).toMatchObject({
      n: 1,
      from: "p1",
      text: "",
      removed: true,
    });
    expect(texts(s, "public")).toEqual(["", "sorry"]);
    expect(result.effects).toContainEqual({
      type: "chatMessageRemoved",
      gameNumber: 1,
      thread: "public",
      n: 1,
      by: "st",
    });
    expect(JSON.stringify(view(s, "p2"))).not.toContain("rude");
    expect(
      refuse(s, as("st"), { type: "deleteMessage", thread: "public", n: 1 }),
    ).toMatch(/already removed/);
  });

  it("storytellers can remove from private threads; nobody else can remove", () => {
    let s = must(seatedGame(), as("p1"), send("neighbour", "x", "p2"));
    const del: Command = { type: "deleteMessage", thread: "dm:p1:p2", n: 1 };
    for (const actor of [as("p1"), as("p2"), as("spec"), SYSTEM]) {
      expect(refuse(s, actor, del)).toMatch(/not allowed/);
    }
    s = must(s, as("st"), del);
    expect(s.chat["dm:p1:p2"].messages[0].removed).toBe(true);
    for (const [thread, n] of [
      ["dm:p1:p2", 2],
      ["dm:p1:p3", 1],
      ["constructor", 1],
    ] as const) {
      refuse(s, as("st"), { type: "deleteMessage", thread, n });
    }
  });
});

describe("chat: history effects", () => {
  it("every message is handed to the host, with its thread and players", () => {
    const result = apply(
      seatedGame(),
      as("p1"),
      send("neighbour", " hi ", "p2"),
    );
    if (!result.ok) throw new Error(result.error);
    expect(result.effects).toEqual([
      {
        type: "chatMessage",
        gameNumber: 1,
        thread: "dm:p1:p2",
        channel: "neighbour",
        players: ["p1", "p2"],
        n: 1,
        from: "p1",
        name: "Alice",
        kind: "player",
        text: "hi",
        phase: { time: "day", number: 0 },
      },
    ]);
  });
});

describe("chat: membership changes", () => {
  it("drops a removed member's id (keeping their name) and takes their DM out of the partner's view", () => {
    let s = chain(seatedGame(), [
      [as("p1"), send("public", "bye")],
      [as("p1"), send("neighbour", "secret", "p2")],
      [as("p2"), send("neighbour", "reply", "p1")],
    ]);
    s = must(s, SYSTEM, { type: "removeMember", member: "p1" });
    expect(s.chat.public.messages[0]).toMatchObject({
      from: null,
      name: "Alice",
      text: "bye",
    });
    expect(s.chat["dm:p1:p2"].messages[0]).toMatchObject({
      from: null,
      name: "Alice",
    });
    // storytellers keep it; the partner's view no longer names p1
    expect(view(s, "st").chat["dm:p1:p2"]).toBeDefined();
    expect(view(s, "p2").chat["dm:p1:p2"]).toBeUndefined();
    expect(checkInvariants(s)).toEqual([]);
  });

  it("a player promoted to storyteller reads every thread; their DMs stay with their partner", () => {
    const s = chain(seatedGame(), [
      [as("p2"), send("neighbour", "x", "p3")],
      [as("p1"), send("neighbour", "y", "p2")],
      [as("st"), { type: "requestPromotion", member: "p1" }],
      [as("p1"), { type: "respondToPromotion", request: "r5", accept: true }],
    ]);
    expect(Object.keys(view(s, "p1").chat).sort()).toEqual([
      "dm:p1:p2",
      "dm:p2:p3",
    ]);
    expect(view(s, "p2").chat["dm:p1:p2"]).toBeDefined();
  });

  it("a new game starts with an empty chat", () => {
    let s = must(seatedGame(), as("p1"), send("public", "gg"));
    s = must(s, as("st"), { type: "resetGame" });
    expect(s.chat).toEqual({});
  });

  it("a game saved before chat loads with none", () => {
    const old = structuredClone(seatedGame()) as Partial<GameState>;
    delete old.chat;
    expect(normalizeState(old as GameState).chat).toEqual({});
  });
});
