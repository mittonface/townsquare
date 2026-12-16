// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startServer } from "./helpers.js";

let server;
let n = 0;
const channel = () => `relay${++n}`;

beforeAll(async () => {
  server = await startServer();
});
afterAll(async () => {
  await server?.stop();
});

// Sockets deliver messages in order, so "the next message is the marker"
// proves nothing else was delivered before it.
const isMarker = (m) => m[0] === "marker";

describe("broadcast", () => {
  it("reaches everyone else in the channel, but not the sender or other channels", async () => {
    const ch = channel();
    const other = channel();
    const host = await server.connect(ch, "host");
    const a = await server.connect(ch, "alice");
    const b = await server.connect(ch, "bob");
    const outsider = await server.connect(other, "carol");
    const outsiderMate = await server.connect(other, "dave");

    a.send("chat", { text: "hi" });
    expect(await host.next()).toEqual(["chat", { text: "hi" }]);
    expect(await b.next()).toEqual(["chat", { text: "hi" }]);

    // the sender gets nothing back: its next message is bob's marker
    b.send("marker", "b");
    expect(await a.next()).toEqual(["marker", "b"]);
    // the other channel got nothing: carol's next message is dave's marker
    outsiderMate.send("marker", "d");
    expect(await outsider.next()).toEqual(["marker", "d"]);
  });

  it("treats channel names case-insensitively", async () => {
    const ch = channel();
    const upper = await server.connect(ch.toUpperCase(), "alice");
    const lower = await server.connect(ch, "bob");
    upper.send("chat", 1);
    expect(await lower.next()).toEqual(["chat", 1]);
    lower.send("chat", 2);
    expect(await upper.next()).toEqual(["chat", 2]);
  });

  it("relays the payload unchanged", async () => {
    const ch = channel();
    const a = await server.connect(ch, "alice");
    const b = await server.connect(ch, "bob");
    // not a host-only command, so this keeps passing once #1 is fixed
    const payload = ["chat", { players: [{ name: "Zoë" }], isNight: false }];
    a.sendRaw(JSON.stringify(payload));
    expect(await b.next()).toEqual(payload);
  });
});

describe("direct", () => {
  it("delivers only each named recipient's sub-payload", async () => {
    const ch = channel();
    const host = await server.connect(ch, "host");
    const a = await server.connect(ch, "alice");
    const b = await server.connect(ch, "bob");
    const c = await server.connect(ch, "carol");

    host.send("direct", {
      alice: ["claim", [1, "alice"]],
      bob: ["nomination", [2, 3]],
    });
    expect(await a.next()).toEqual(["claim", [1, "alice"]]);
    expect(await b.next()).toEqual(["nomination", [2, 3]]);

    // carol was not named: her next message is the marker
    a.send("marker", 1);
    expect(await c.next()).toEqual(["marker", 1]);
  });

  it("can be sent from a player to the host", async () => {
    const ch = channel();
    const host = await server.connect(ch, "host");
    const a = await server.connect(ch, "alice");
    const b = await server.connect(ch, "bob");
    a.send("direct", { host: ["getGamestate", "alice"] });
    expect(await host.next()).toEqual(["getGamestate", "alice"]);
    host.send("marker", 1);
    expect(await b.next()).toEqual(["marker", 1]);
  });

  it("is not echoed to the sender even if it names itself", async () => {
    const ch = channel();
    const a = await server.connect(ch, "alice");
    const b = await server.connect(ch, "bob");
    a.send("direct", { alice: ["self", 1], bob: ["hello", 2] });
    expect(await b.next()).toEqual(["hello", 2]);
    b.send("marker", 1);
    expect(await a.next()).toEqual(["marker", 1]);
  });

  it("survives malformed direct JSON without dropping the connection", async () => {
    const ch = channel();
    const a = await server.connect(ch, "alice");
    const b = await server.connect(ch, "bob");
    a.sendRaw('["direct", {broken');
    a.send("marker", 1);
    expect(await b.next()).toEqual(["marker", 1]);
    expect(a.isOpen).toBe(true);
  });
});

describe("ping", () => {
  it("from the host goes to all players, with latency replaced by a number", async () => {
    const ch = channel();
    const host = await server.connect(ch, "host");
    const a = await server.connect(ch, "alice");
    const b = await server.connect(ch, "bob");
    host.send("ping", [2, "latency"]);
    for (const p of [a, b]) {
      const msg = await p.next();
      expect(msg[0]).toBe("ping");
      expect(msg[1][0]).toBe(2);
      expect(msg[1][1]).not.toBe("latency");
      expect(Number.isFinite(parseInt(msg[1][1], 10))).toBe(true);
    }
  });

  it("from a player goes only to the host", async () => {
    const ch = channel();
    const host = await server.connect(ch, "host");
    const a = await server.connect(ch, "alice");
    const b = await server.connect(ch, "bob");
    a.send("ping", ["alice", "latency"]);
    const msg = await host.next();
    expect(msg[0]).toBe("ping");
    expect(msg[1][0]).toBe("alice");
    expect(Number.isFinite(parseInt(msg[1][1], 10))).toBe(true);

    // bob did not get alice's ping
    a.send("marker", 1);
    expect(await b.next()).toEqual(["marker", 1]);
  });

  it("from a player with no host present goes nowhere", async () => {
    const ch = channel();
    const a = await server.connect(ch, "alice");
    const b = await server.connect(ch, "bob");
    a.send("ping", ["alice", "latency"]);
    a.send("marker", 1);
    expect(await b.next(isMarker)).toEqual(["marker", 1]);
    expect(b.messages).toEqual([]);
  });
});

describe("sender identity", () => {
  // Bug: the server relays host-only commands from any player, so a player
  // can impersonate the storyteller (#1)
  it.fails.each(["gs", "edition", "player", "clear"])(
    "does not relay host-only command %s from a non-host [known bug #1]",
    async (command) => {
      const ch = channel();
      await server.connect(ch, "host");
      const mallory = await server.connect(ch, "mallory");
      const victim = await server.connect(ch, "victim");
      mallory.send(command, {});
      try {
        mallory.send("marker", 1);
      } catch {
        // a fix may already have closed mallory's socket
      }
      // Only the forged command reaching the victim counts as the bug. The
      // marker arriving first, or nothing arriving because the server closed
      // mallory, both mean it was blocked.
      const outcome = await victim
        .next(() => true, 1000)
        .then(
          (m) => (m[0] === command ? "relayed" : "blocked"),
          () => "blocked",
        );
      expect(outcome).toBe("blocked");
    },
  );
});

describe("oversized messages", () => {
  it("rejects messages over 1 MiB instead of relaying them", async () => {
    const ch = channel();
    const sender = await server.connect(ch, "alice");
    const receiver = await server.connect(ch, "bob");
    sender.send("chat", "x".repeat(1024 * 1024 + 1));
    const outcome = await Promise.race([
      sender.closed.then(() => "closed"),
      receiver
        .next(() => true, 3000)
        .then(
          () => "relayed",
          () => "dropped",
        ),
    ]);
    expect(outcome).not.toBe("relayed");
  });

  it("closes the sender with 1009 and keeps the channel working", async () => {
    const ch = channel();
    const sender = await server.connect(ch, "alice");
    const receiver = await server.connect(ch, "bob");
    const other = await server.connect(ch, "carol");
    sender.send("chat", "x".repeat(1024 * 1024));
    expect((await sender.closed).code).toBe(1009);
    other.send("marker", 1);
    expect(await receiver.next()).toEqual(["marker", 1]);
  });

  it("relays a message just under the limit", async () => {
    const ch = channel();
    const sender = await server.connect(ch, "alice");
    const receiver = await server.connect(ch, "bob");
    const text = "x".repeat(1024 * 1024 - 20);
    sender.send("chat", text);
    expect(await receiver.next()).toEqual(["chat", text]);
  });
});

describe("invalid messages", () => {
  it.each([
    ["not JSON", "hello"],
    ["a JSON object", '{"command":"chat"}'],
    ["a JSON string", '"chat"'],
    ["an empty array", "[]"],
    ["a non-string command", "[1, 2]"],
    ["an extra element", '["chat", 1, 2]'],
  ])("drops %s without closing the sender", async (_, raw) => {
    const ch = channel();
    const a = await server.connect(ch, "alice");
    const b = await server.connect(ch, "bob");
    a.sendRaw(raw);
    a.send("marker", 1);
    expect(await b.next()).toEqual(["marker", 1]);
    expect(a.isOpen).toBe(true);
  });

  it("drops binary messages", async () => {
    const ch = channel();
    const a = await server.connect(ch, "alice");
    const b = await server.connect(ch, "bob");
    a.ws.send(Buffer.from('["chat",1]'), { binary: true });
    a.send("marker", 1);
    expect(await b.next()).toEqual(["marker", 1]);
  });

  it("relays text frames as text", async () => {
    const ch = channel();
    const a = await server.connect(ch, "alice");
    const b = await server.connect(ch, "bob");
    const binary = new Promise((resolve) =>
      b.ws.once("message", (data, isBinary) => resolve(isBinary)),
    );
    a.send("chat", 1);
    expect(await binary).toBe(false);
  });

  it("parses commands with whitespace", async () => {
    const ch = channel();
    const host = await server.connect(ch, "host");
    const a = await server.connect(ch, "alice");
    const b = await server.connect(ch, "bob");
    a.sendRaw(' [ "direct" , { "host": ["hi", 1] } ]');
    expect(await host.next()).toEqual(["hi", 1]);
    a.send("marker", 1);
    expect(await b.next()).toEqual(["marker", 1]);
  });

  it("does not deliver direct messages through inherited keys", async () => {
    const ch = channel();
    const a = await server.connect(ch, "alice");
    const b = await server.connect(ch, "constructor");
    a.send("direct", {});
    a.send("marker", 1);
    expect(await b.next()).toEqual(["marker", 1]);
  });
});
