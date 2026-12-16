// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createRequire } from "node:module";
import { startServer, makePlayerIdentity, delay } from "./helpers.js";

const require = createRequire(import.meta.url);
const { createLogger } = require("../../server/logger.js");
const { loadConfig } = require("../../server/config.js");

function memoryStream() {
  const lines = [];
  return {
    lines,
    write: (line) => lines.push(line),
    get records() {
      return lines.map((l) => JSON.parse(l));
    },
  };
}

describe("createLogger", () => {
  it("writes one JSON object per line with time, level and message", () => {
    const stream = memoryStream();
    createLogger({ stream }).info("hello", { channel: "abc" });
    expect(stream.lines).toHaveLength(1);
    expect(stream.lines[0].endsWith("\n")).toBe(true);
    const [record] = stream.records;
    expect(record).toMatchObject({
      level: "info",
      msg: "hello",
      channel: "abc",
    });
    expect(new Date(record.time).toString()).not.toBe("Invalid Date");
  });

  it("drops records below the level", () => {
    const stream = memoryStream();
    const logger = createLogger({ level: "warn", stream });
    logger.debug("a");
    logger.info("b");
    logger.warn("c");
    logger.error("d");
    expect(stream.records.map((r) => r.msg)).toEqual(["c", "d"]);
  });

  it("logs nothing when silent", () => {
    const stream = memoryStream();
    createLogger({ level: "silent", stream }).error("x");
    expect(stream.lines).toEqual([]);
  });

  it("serialises errors without their stack", () => {
    const stream = memoryStream();
    createLogger({ stream }).error("oops", { error: new TypeError("bad") });
    expect(stream.records[0].error).toEqual({
      name: "TypeError",
      message: "bad",
    });
  });

  it("rejects an unknown level", () => {
    expect(() => createLogger({ level: "verbose" })).toThrow(/verbose/);
  });

  it("is configured by LOG_LEVEL", () => {
    expect(() =>
      loadConfig({ NODE_ENV: "development", LOG_LEVEL: "loud" }),
    ).toThrow(/loud/);
  });
});

describe("server logs", () => {
  // debug is the most verbose level: if nothing leaks here, nothing leaks
  const stream = memoryStream();
  let server;
  beforeAll(async () => {
    server = await startServer({
      logger: createLogger({ level: "debug", stream }),
    });
  });
  afterAll(async () => {
    await server?.stop();
  });

  it("records connection lifecycle events, but never payloads or IPs", async () => {
    const { playerId, playerSecret } = await makePlayerIdentity();
    const host = await server.connect("logs1", "host");
    const player = await server.connect("logs1", playerId, {
      secret: playerSecret,
    });
    host.send("direct", { [playerId]: ["role", "SECRET-ROLE-imp"] });
    await player.next();
    player.send("chat", "SECRET-CHAT-text");
    await host.next();
    player.sendRaw("SECRET-GARBAGE");
    const dupe = await server.connect("logs1", "host");
    await dupe.closed;
    const fake = await server.connect("logs1", playerId, { secret: "nope" });
    await fake.closed;
    await player.close();
    await delay(50);

    const output = stream.lines.join("");
    const msgs = stream.records.map((r) => r.msg);
    expect(msgs).toEqual(
      expect.arrayContaining([
        "connected",
        "disconnected",
        "rejected duplicate host",
        "rejected player secret",
        "message",
        "dropped invalid message",
      ]),
    );
    expect(output).not.toMatch(/SECRET/);
    expect(output).not.toMatch(/127\.0\.0\.1|::1|::ffff/);
    expect(output).not.toContain(playerSecret);
    for (const record of stream.records) {
      expect(["debug", "info", "warn", "error"]).toContain(record.level);
    }
  });

  it("logs nothing at debug level for messages when the level is info", async () => {
    const quiet = memoryStream();
    const s = await startServer({ logger: createLogger({ stream: quiet }) });
    const a = await s.connect("logs2", "alice");
    const b = await s.connect("logs2", "bob");
    a.send("chat", 1);
    await b.next();
    await s.stop();
    expect(quiet.records.map((r) => r.msg)).not.toContain("message");
    expect(quiet.records.map((r) => r.msg)).toContain("connected");
  });
});
