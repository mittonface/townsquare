// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import WebSocket from "ws";
import { startServer, makePlayerIdentity, ALLOWED_ORIGIN } from "./helpers.js";

let server;
let n = 0;
const channel = () => `conn${++n}`;

beforeAll(async () => {
  server = await startServer();
});
afterAll(async () => {
  await server?.stop();
});

describe("origin check", () => {
  it.each([
    "http://localhost:8080",
    "http://localhost",
    "https://someone.github.io",
    "https://clocktower.live",
  ])("accepts %s", async (origin) => {
    const c = await server.connect(channel(), "player", { origin });
    expect(c.isOpen).toBe(true);
  });

  it.each(["https://example.com", "https://a.b.github.io"])(
    "rejects %s",
    async (origin) => {
      await expect(
        server.connect(channel(), "player", { origin }),
      ).rejects.toThrow(/handshake rejected: 401/);
    },
  );

  it("rejects connections without an origin header", async () => {
    await expect(
      server.connect(channel(), "player", { origin: null }),
    ).rejects.toThrow(/handshake rejected: 401/);
  });

  it.each([
    "https://clocktower.live.evil.com",
    "http://localhost.attacker.net",
    "https://evil.github.io.example.com",
    "https://evilclocktower.live",
    "ftp://clocktower.live",
  ])("rejects look-alike origin %s", async (origin) => {
    await expect(
      server.connect(channel(), "player", { origin }),
    ).rejects.toThrow(/handshake rejected/);
  });
});

describe("configured origins", () => {
  let custom;
  beforeAll(async () => {
    custom = await startServer({
      allowedOrigins: ["example.com", "https://*.example.org"],
    });
  });
  afterAll(async () => {
    await custom?.stop();
  });

  it.each([
    "https://example.com",
    "http://example.com:3000",
    "https://game.example.org",
  ])("accepts %s", async (origin) => {
    const c = await custom.connect(channel(), "player", { origin });
    expect(c.isOpen).toBe(true);
  });

  it.each([
    "http://localhost:8080",
    "https://clocktower.live",
    "http://game.example.org",
    "https://a.b.example.org",
  ])("rejects %s", async (origin) => {
    await expect(
      custom.connect(channel(), "player", { origin }),
    ).rejects.toThrow(/handshake rejected: 401/);
  });
});

describe("connection url", () => {
  it.each([
    ["a channel that is too long", "abcdefghijk", "player"],
    ["a channel with punctuation", "my-game", "player"],
    ["an empty player id", "game", ""],
    ["a player id with spaces", "game", "a b"],
    ["a player id that is too long", "game", "x".repeat(65)],
  ])("rejects %s with 400", async (_, ch, playerId) => {
    await expect(server.connect(ch, playerId)).rejects.toThrow(
      /handshake rejected: 400/,
    );
  });

  it("rejects a url without a player id", async () => {
    const ws = new WebSocket(`${server.url}game`, { origin: ALLOWED_ORIGIN });
    const status = await new Promise((resolve) => {
      ws.once("unexpected-response", (req, res) => resolve(res.statusCode));
      ws.once("open", () => resolve("open"));
      ws.once("error", () => {});
    });
    ws.terminate();
    expect(status).toBe(400);
  });
});

describe("host", () => {
  it("closes a duplicate host with a reason", async () => {
    const ch = channel();
    const host = await server.connect(ch, "host");
    const dupe = await server.connect(ch, "host");
    const { reason } = await dupe.closed;
    expect(reason).toBe(`The channel "${ch}" already has a host`);
    expect(host.isOpen).toBe(true);
  });

  it("treats channel names case-insensitively for duplicate hosts", async () => {
    const ch = channel();
    await server.connect(ch.toUpperCase(), "host");
    const dupe = await server.connect(ch, "host");
    const { reason } = await dupe.closed;
    expect(reason).toMatch(/already has a host/);
  });

  it("allows a new host after the first one disconnects", async () => {
    const ch = channel();
    const first = await server.connect(ch, "host");
    await first.close();
    const second = await server.connect(ch, "host");
    const player = await server.connect(ch, "player");
    player.send("ping", ["player", "latency"]);
    // the new host is a fully working host: it receives player pings
    await second.next((m) => m[0] === "ping");
    expect(second.isOpen).toBe(true);
  });

  // Bug: "host" has no secret, so anyone can take over the storyteller seat
  // while the real host is reconnecting (#3)
  it.fails(
    "rejects a host with a different secret after the first host drops [known bug #3]",
    async () => {
      const ch = channel();
      const first = await server.connect(ch, "host", { secret: "real-host" });
      await first.close();
      // A fix may refuse the handshake or close the socket afterwards; both
      // count as "rejected". Only receiving host traffic counts as the bug.
      const hijacker = await server
        .connect(ch, "host", { secret: "attacker" })
        .catch(() => null);
      if (!hijacker) return; // refused at the handshake: fixed
      // if the hijacker became host, it receives player pings
      const player = await server.connect(ch, "player");
      player.send("ping", ["player", "latency"]);
      const outcome = await Promise.race([
        hijacker.closed.then(() => "rejected"),
        hijacker
          .next((m) => m[0] === "ping")
          .then(
            () => "became host",
            () => "rejected",
          ),
      ]);
      expect(outcome).toBe("rejected");
    },
  );
});

describe("__s_ player ids", () => {
  it("accepts a player id hashed by the client with the matching secret", async () => {
    const { playerId, playerSecret } = await makePlayerIdentity();
    const ch = channel();
    const host = await server.connect(ch, "host");
    const player = await server.connect(ch, playerId, { secret: playerSecret });
    player.send("ping", [playerId, "latency"]);
    const msg = await host.next((m) => m[0] === "ping");
    expect(msg[1][0]).toBe(playerId);
    expect(player.isOpen).toBe(true);
  });

  it("rejects a player id with a missing secret", async () => {
    const { playerId } = await makePlayerIdentity();
    const player = await server.connect(channel(), playerId);
    const { reason } = await player.closed;
    expect(reason).toBe("Player secret failed to validate.");
  });

  it("rejects a player id with the wrong secret", async () => {
    const { playerId } = await makePlayerIdentity();
    const other = await makePlayerIdentity();
    const player = await server.connect(channel(), playerId, {
      secret: other.playerSecret,
    });
    const { reason } = await player.closed;
    expect(reason).toBe("Player secret failed to validate.");
  });

  it("does not deliver messages from a rejected impersonator", async () => {
    const ch = channel();
    const { playerId } = await makePlayerIdentity();
    const victim = await server.connect(ch, "watcher");
    const fake = await server.connect(ch, playerId, { secret: "nope" });
    await fake.closed;
    const legit = await server.connect(ch, "legit");
    legit.send("marker", 1);
    expect(await victim.next()).toEqual(["marker", 1]);
  });
});
