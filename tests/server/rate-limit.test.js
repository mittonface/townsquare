// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createRequire } from "node:module";
import { startServer, delay, makePlayerIdentity } from "./helpers.js";

const require = createRequire(import.meta.url);
const { createTokenBucket } = require("../../server/server.js");
const { loadConfig } = require("../../server/config.js");

// a small bucket so tests run quickly: 5 messages at once, then 20 per second
const BURST = 5;
const PER_SECOND = 20;

let server;
let n = 0;
const session = () => `rate${++n}`;

beforeAll(async () => {
  server = await startServer({
    rateLimit: { burst: BURST, perSecond: PER_SECOND },
  });
});
afterAll(async () => {
  await server?.stop();
});

const ping = (client) => client.send({ t: "ping" });

async function spam(client, count) {
  for (let i = 0; i < count; i++) ping(client);
  return client.closed;
}

/** Wait for `count` pongs on `client`. */
async function pongs(client, count) {
  for (let i = 0; i < count; i++) {
    expect(await client.next((m) => m.t === "pong")).toEqual({ t: "pong" });
  }
}

describe("createTokenBucket", () => {
  it("allows a burst, then refills at the given rate", () => {
    let t = 0;
    const bucket = createTokenBucket({ burst: 3, perSecond: 2 }, () => t);
    expect([1, 2, 3, 4].map(() => bucket.take())).toEqual([
      true,
      true,
      true,
      false,
    ]);
    t = 499;
    expect(bucket.take()).toBe(false);
    t = 500;
    expect(bucket.take()).toBe(true);
    expect(bucket.take()).toBe(false);
  });

  it("never holds more than the burst", () => {
    let t = 0;
    const bucket = createTokenBucket({ burst: 2, perSecond: 100 }, () => t);
    t = 60 * 1000;
    expect([1, 2, 3].map(() => bucket.take())).toEqual([true, true, false]);
  });
});

describe("rate limit", () => {
  it("serves a burst within the budget", async () => {
    const a = await server.connect(session());
    for (let i = 0; i < BURST; i++) ping(a);
    await pongs(a, BURST);
    expect(a.isOpen).toBe(true);
  });

  it("closes the socket with 4003 when the budget is exceeded", async () => {
    const id = session();
    const a = await server.connect(id);
    const b = await server.connect(id);
    const { code } = await spam(a, BURST * 4);
    expect(code).toBe(4003);
    expect(b.isOpen).toBe(true);
  });

  it("does not serve messages over the budget", async () => {
    const a = await server.connect(session());
    await spam(a, BURST * 4);
    expect(a.messages.filter((m) => m.t === "pong").length).toBeLessThanOrEqual(
      BURST,
    );
  });

  it("allows a steady rate below the refill rate indefinitely", async () => {
    const a = await server.connect(session());
    // 3x the burst, at half the refill rate
    const total = BURST * 3;
    for (let i = 0; i < total; i++) {
      ping(a);
      await delay(1000 / (PER_SECOND / 2));
    }
    await pongs(a, total);
    expect(a.isOpen).toBe(true);
  });

  it("gives each connection its own bucket", async () => {
    const id = session();
    const a = await server.connect(id);
    const b = await server.connect(id);
    await spam(a, BURST * 4);
    // bob's own full budget, even though alice just ran out
    for (let i = 0; i < BURST; i++) ping(b);
    await pongs(b, BURST);
    expect(b.isOpen).toBe(true);
  });
});

describe("close codes", () => {
  it("closes a member with a bad secret with 4002", async () => {
    const { playerId } = await makePlayerIdentity();
    const other = await makePlayerIdentity();
    const fake = await server.connect(session());
    fake.send({
      t: "join",
      member: { id: playerId, secret: other.playerSecret, name: "x" },
      as: "player",
    });
    expect((await fake.closed).code).toBe(4002);
  });

  it("closes a player joining a session nobody hosts with 4004", async () => {
    const { playerId, playerSecret } = await makePlayerIdentity();
    const player = await server.connect(session());
    player.send({
      t: "join",
      member: { id: playerId, secret: playerSecret, name: "x" },
      as: "player",
    });
    expect((await player.closed).code).toBe(4004);
  });
});

describe("RATE_LIMIT_* env vars", () => {
  const env = { NODE_ENV: "development" };

  it("are read when set", () => {
    expect(
      loadConfig({ ...env, RATE_LIMIT_BURST: "50", RATE_LIMIT_PER_SECOND: "5" })
        .rateLimit,
    ).toEqual({ burst: 50, perSecond: 5 });
  });

  it("leave the defaults alone when unset", () => {
    expect(loadConfig({ ...env, RATE_LIMIT_BURST: "50" }).rateLimit).toEqual({
      burst: 50,
    });
  });
});
