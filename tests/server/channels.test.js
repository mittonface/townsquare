// @vitest-environment node
import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { startServer, delay } from "./helpers.js";

const TOKEN = "t";
let server;

// a fresh server per test, so the gauges only count this test's sockets
beforeEach(async () => {
  server = await startServer({ metrics: { token: TOKEN } });
});
afterEach(async () => {
  await server?.stop();
});

async function gauges() {
  const res = await fetch(`${server.httpUrl}/metrics`, {
    headers: { Authorization: `Bearer ${TOKEN}` },
  });
  const text = await res.text();
  const read = (name) =>
    Number(text.match(new RegExp(`^${name}\\{[^}]*\\} (\\d+)$`, "m"))[1]);
  return {
    channels: read("channels_concurrent"),
    sockets: read("channel_sockets"),
  };
}

/** Poll until the gauges match, since the server sees the close a bit later. */
async function expectGauges(expected) {
  const deadline = Date.now() + 2000;
  let actual;
  while (Date.now() < deadline) {
    actual = await gauges();
    if (
      actual.channels === expected.channels &&
      actual.sockets === expected.sockets
    ) {
      break;
    }
    await delay(10);
  }
  expect(actual).toEqual(expected);
}

describe("channel membership", () => {
  it("removes a socket from its channel as soon as it closes", async () => {
    const a = await server.connect("chan1", "alice");
    await server.connect("chan1", "bob");
    await expectGauges({ channels: 1, sockets: 2 });
    await a.close();
    await expectGauges({ channels: 1, sockets: 1 });
  });

  it("deletes a channel as soon as its last socket closes", async () => {
    const a = await server.connect("chan2", "alice");
    const b = await server.connect("chan3", "bob");
    await expectGauges({ channels: 2, sockets: 2 });
    await a.close();
    await expectGauges({ channels: 1, sockets: 1 });
    b.ws.terminate();
    await expectGauges({ channels: 0, sockets: 0 });
  });

  it("does not keep sockets across many reconnects", async () => {
    await server.connect("chan4", "host");
    for (let i = 0; i < 10; i++) {
      const p = await server.connect("chan4", "player");
      await p.close();
    }
    await expectGauges({ channels: 1, sockets: 1 });
  });

  it("never adds rejected sockets to a channel", async () => {
    await server.connect("chan5", "host");
    const dupe = await server.connect("chan5", "host");
    await dupe.closed;
    const fake = await server.connect("chan5", "__s_fake", { secret: "x" });
    await fake.closed;
    await expectGauges({ channels: 1, sockets: 1 });
  });

  it("still relays after members leave and rejoin", async () => {
    const a = await server.connect("chan6", "alice");
    const b = await server.connect("chan6", "bob");
    await b.close();
    const c = await server.connect("chan6", "carol");
    a.send("chat", 1);
    expect(await c.next()).toEqual(["chat", 1]);
  });
});
