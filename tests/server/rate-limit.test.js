// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createRequire } from "node:module";
import { startServer, delay } from "./helpers.js";

const require = createRequire(import.meta.url);
const { createTokenBucket } = require("../../server/server.js");
const { loadConfig } = require("../../server/config.js");

// a small bucket so tests run quickly: 5 messages at once, then 20 per second
const BURST = 5;
const PER_SECOND = 20;

let server;
let n = 0;
const channel = () => `rate${++n}`;

beforeAll(async () => {
  server = await startServer({
    rateLimit: { burst: BURST, perSecond: PER_SECOND },
  });
});
afterAll(async () => {
  await server?.stop();
});

async function spam(client, count) {
  for (let i = 0; i < count; i++) client.send("chat", i);
  return client.closed;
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
  it("relays a burst within the budget", async () => {
    const ch = channel();
    const a = await server.connect(ch, "alice");
    const b = await server.connect(ch, "bob");
    for (let i = 0; i < BURST; i++) a.send("chat", i);
    for (let i = 0; i < BURST; i++) {
      expect(await b.next()).toEqual(["chat", i]);
    }
    expect(a.isOpen).toBe(true);
  });

  it("closes the socket with 4003 when the budget is exceeded", async () => {
    const ch = channel();
    const a = await server.connect(ch, "alice");
    const b = await server.connect(ch, "bob");
    const { code } = await spam(a, BURST * 4);
    expect(code).toBe(4003);
    expect(b.isOpen).toBe(true);
  });

  it("does not relay messages over the budget", async () => {
    const ch = channel();
    const a = await server.connect(ch, "alice");
    const b = await server.connect(ch, "bob");
    await spam(a, BURST * 4);
    await delay(50);
    expect(b.messages.length).toBeLessThanOrEqual(BURST + 1);
  });

  it("allows a steady rate below the refill rate indefinitely", async () => {
    const ch = channel();
    const a = await server.connect(ch, "alice");
    const b = await server.connect(ch, "bob");
    // 3x the burst, at half the refill rate
    const total = BURST * 3;
    for (let i = 0; i < total; i++) {
      a.send("chat", i);
      await delay(1000 / (PER_SECOND / 2));
    }
    for (let i = 0; i < total; i++) {
      expect(await b.next()).toEqual(["chat", i]);
    }
    expect(a.isOpen).toBe(true);
  });

  it("gives each connection its own bucket", async () => {
    const ch = channel();
    const a = await server.connect(ch, "alice");
    const b = await server.connect(ch, "bob");
    await spam(a, BURST * 4);
    // bob's own full budget, even though alice just ran out
    for (let i = 0; i < BURST; i++) b.send("chat", i);
    const c = await server.connect(ch, "carol");
    c.send("marker", 2);
    expect(await b.next((m) => m[0] === "marker")).toEqual(["marker", 2]);
    expect(b.isOpen).toBe(true);
  });
});

describe("close codes", () => {
  it("closes a duplicate host with 4001", async () => {
    const ch = channel();
    await server.connect(ch, "host");
    const dupe = await server.connect(ch, "host");
    expect((await dupe.closed).code).toBe(4001);
  });

  it("closes a player with a bad secret with 4002", async () => {
    const fake = await server.connect(channel(), "__s_fake", { secret: "x" });
    expect((await fake.closed).code).toBe(4002);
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
