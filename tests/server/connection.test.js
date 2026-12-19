// @vitest-environment node
// Transport protections that don't depend on the protocol: the origin check,
// the connection URL, the payload limit and what is done with frames that
// aren't protocol messages. Joining, identity and storyteller binding are in
// v2/join.test.js.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startServer } from "./helpers.js";

let server;
let n = 0;
const session = () => `conn${++n}`;

beforeAll(async () => {
  server = await startServer();
});
afterAll(async () => {
  await server?.stop();
});

/** The pong that answers a ping proves the socket is open and served. */
const ping = async (client) => {
  client.send({ t: "ping" });
  return client.next((m) => m.t === "pong");
};

describe("origin check", () => {
  it.each(["http://localhost:8080", "http://localhost"])(
    "accepts %s",
    async (origin) => {
      const c = await server.connect(session(), { origin });
      expect(c.isOpen).toBe(true);
    },
  );

  // the default is localhost only (#320)
  it.each([
    "https://example.com",
    "https://someone.github.io",
    "https://clocktower.live",
  ])("rejects %s", async (origin) => {
    await expect(server.connect(session(), { origin })).rejects.toThrow(
      /handshake rejected: 401/,
    );
  });

  it("rejects connections without an origin header", async () => {
    await expect(server.connect(session(), { origin: null })).rejects.toThrow(
      /handshake rejected: 401/,
    );
  });

  it.each([
    "https://clocktower.live.evil.com",
    "http://localhost.attacker.net",
    "https://evil.github.io.example.com",
    "https://evilclocktower.live",
    "ftp://clocktower.live",
  ])("rejects look-alike origin %s", async (origin) => {
    await expect(server.connect(session(), { origin })).rejects.toThrow(
      /handshake rejected/,
    );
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
    const c = await custom.connect(session(), { origin });
    expect(c.isOpen).toBe(true);
  });

  it.each([
    "http://localhost:8080",
    "https://clocktower.live",
    "http://game.example.org",
    "https://a.b.example.org",
  ])("rejects %s", async (origin) => {
    await expect(custom.connect(session(), { origin })).rejects.toThrow(
      /handshake rejected: 401/,
    );
  });
});

describe("connection url", () => {
  it("accepts /v2/<session>, case-insensitively", async () => {
    const c = await server.connect(null, { path: "v2/MyGame" });
    expect(await ping(c)).toMatchObject({ t: "pong", now: expect.any(Number) });
  });

  it.each([
    ["a session that is too long", "v2/abcdefghijk"],
    ["a session with punctuation", "v2/my-game"],
    ["no session", "v2/"],
    ["an extra segment", "v2/game/host"],
    ["another version", "v3/game"],
    ["the root", ""],
    ["the old relay's /<channel>/<playerId>", "game/host"],
    ["the old relay with a secret", "game/__s_abc?secret=x"],
  ])("rejects %s with 400", async (_, path) => {
    await expect(server.connect(null, { path })).rejects.toThrow(
      /handshake rejected: 400/,
    );
  });
});

describe("oversized messages", () => {
  it("closes the sender with 1009 and keeps the session working", async () => {
    const id = session();
    const sender = await server.connect(id);
    const other = await server.connect(id);
    sender.sendRaw(JSON.stringify({ t: "ping", pad: "x".repeat(1024 * 1024) }));
    expect((await sender.closed).code).toBe(1009);
    expect(await ping(other)).toMatchObject({
      t: "pong",
      now: expect.any(Number),
    });
  });

  it("accepts a message just under the limit", async () => {
    const c = await server.connect(session());
    // a padded ping reaches the protocol, which answers it
    c.sendRaw(JSON.stringify({ t: "ping", pad: "x".repeat(1024 * 1024 - 40) }));
    expect(await c.next()).toMatchObject({
      t: "pong",
      now: expect.any(Number),
    });
    expect(c.isOpen).toBe(true);
  });
});

describe("invalid messages", () => {
  it.each([
    ["not JSON", "hello"],
    ["a JSON array (the old relay's format)", '["gs", {}]'],
    ["a JSON string", '"ping"'],
    ["an unknown type", '{"t":"chat"}'],
  ])("answers %s with bad_message without closing", async (_, raw) => {
    const c = await server.connect(session());
    c.sendRaw(raw);
    expect(await c.next()).toMatchObject({ t: "error", code: "bad_message" });
    expect(await ping(c)).toMatchObject({ t: "pong", now: expect.any(Number) });
  });

  it("drops binary messages silently", async () => {
    const c = await server.connect(session());
    c.ws.send(Buffer.from('{"t":"ping"}'), { binary: true });
    // an answer would come before the pong
    expect(await ping(c)).toMatchObject({ t: "pong", now: expect.any(Number) });
    expect(c.messages).toEqual([]);
  });

  it("answers with text frames", async () => {
    const c = await server.connect(session());
    const binary = new Promise((resolve) =>
      c.ws.once("message", (data, isBinary) => resolve(isBinary)),
    );
    c.send({ t: "ping" });
    expect(await binary).toBe(false);
  });
});
