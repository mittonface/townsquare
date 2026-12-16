// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { startServer } from "./helpers.js";

// Budget is 5 * PING_INTERVAL / 1000 messages between pongs: 5 here.
const PING_INTERVAL = 1000;
const BUDGET = (5 * PING_INTERVAL) / 1000;
const SPAM_REASON =
  "Your app seems to be malfunctioning, please clear your browser cache.";

let server;
let n = 0;
const channel = () => `rate${++n}`;

beforeAll(async () => {
  server = await startServer({ pingInterval: PING_INTERVAL });
});
afterAll(async () => {
  await server?.stop();
});

async function spam(client, count) {
  for (let i = 0; i < count; i++) client.send("chat", i);
  return client.closed;
}

describe("rate limit", () => {
  it("relays messages within the budget", async () => {
    const ch = channel();
    const a = await server.connect(ch, "alice");
    const b = await server.connect(ch, "bob");
    for (let i = 0; i < BUDGET; i++) a.send("chat", i);
    for (let i = 0; i < BUDGET; i++) {
      expect(await b.next()).toEqual(["chat", i]);
    }
    expect(a.isOpen).toBe(true);
  });

  it("closes the socket when the budget is exceeded", async () => {
    const ch = channel();
    const a = await server.connect(ch, "alice");
    const b = await server.connect(ch, "bob");
    const { reason } = await spam(a, BUDGET * 4);
    expect(reason).toBe(SPAM_REASON);
    expect(b.isOpen).toBe(true);
  });

  it("resets the budget after each heartbeat pong", async () => {
    const ch = channel();
    const a = await server.connect(ch, "alice");
    const b = await server.connect(ch, "bob");
    // spread 2x the budget across ~3 ping intervals
    const total = BUDGET * 2;
    for (let i = 0; i < total; i++) {
      a.send("chat", i);
      await new Promise((r) => setTimeout(r, (PING_INTERVAL * 3) / total));
    }
    for (let i = 0; i < total; i++) {
      expect(await b.next()).toEqual(["chat", i]);
    }
    expect(a.isOpen).toBe(true);
  });

  // Bug: the spam close uses code 1000, which the client treats as an
  // intentional close and does not reconnect (#36)
  it.fails(
    "closes with a non-1000 application close code [known bug #36]",
    async () => {
      const a = await server.connect(channel(), "alice");
      const timeout = new Promise((r) =>
        setTimeout(() => r({ code: "not closed" }), 3000),
      );
      const { code } = await Promise.race([spam(a, BUDGET * 4), timeout]);
      expect(code).not.toBe(1000);
    },
  );
});
