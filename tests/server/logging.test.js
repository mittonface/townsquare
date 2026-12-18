// @vitest-environment node
import { describe, it, expect, vi } from "vitest";
import { createRequire } from "node:module";
import { seatedGame, startV2Server } from "./v2/helpers.js";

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

  it("records connection lifecycle events, but never payloads or IPs", async () => {
    const srv = await startV2Server({
      logger: createLogger({ level: "debug", stream }),
    });
    try {
      const { st, a, seats } = await seatedGame(srv, "logs1");
      // an account's pronouns (#307) go into the game with addMember
      await srv.join("logs1", "player", {
        account: srv.accounts.create("Pat", {
          pronouns: "SECRET-ACCOUNT-PRONOUNS",
        }),
      });
      await st.must({
        type: "setSeatLabel",
        seat: seats[1],
        label: "SECRET-NAME",
      });
      // an empty seat's pronouns (#307: the storyteller's note)
      const added = await st.must({ type: "addSeat" });
      await st.must({
        type: "setPronouns",
        seat: added.public.seats.at(-1),
        pronouns: "SECRET-PRONOUNS",
      });
      a.send("SECRET-GARBAGE");
      await a.next((m) => m.t === "error");
      await expect(
        srv.connect("logs1", { cookie: "test-account=SECRET-WRONG" }),
      ).rejects.toThrow(/401/);
      const usurper = await srv.connect("logs1");
      usurper.send({ t: "join", as: "storyteller" });
      await usurper.closed;
      await a.close();
      // the server logs the close once it has handled it
      await vi.waitFor(
        () =>
          expect(stream.records.map((r) => r.msg)).toEqual(
            expect.arrayContaining(["left", "disconnected"]),
          ),
        { interval: 5 },
      );
    } finally {
      await srv.stop();
    }

    const output = stream.lines.join("");
    const msgs = stream.records.map((r) => r.msg);
    expect(msgs).toEqual(
      expect.arrayContaining([
        "connected",
        "session created",
        "joined",
        "command",
        "left",
        "disconnected",
        "rejected upgrade",
        "rejected storyteller join",
        "dropped invalid message",
      ]),
    );
    expect(output).not.toMatch(/SECRET/);
    expect(output).not.toMatch(/127\.0\.0\.1|::1|::ffff/);
    for (const record of stream.records) {
      expect(["debug", "info", "warn", "error"]).toContain(record.level);
    }
  });

  it("logs nothing at debug level for messages when the level is info", async () => {
    const quiet = memoryStream();
    const srv = await startV2Server({
      logger: createLogger({ stream: quiet }),
    });
    const st = await srv.join("logs2", "storyteller");
    await st.must({ type: "addSeats", count: 1 });
    await srv.stop();
    expect(quiet.records.map((r) => r.msg)).not.toContain("command");
    expect(quiet.records.map((r) => r.msg)).toContain("connected");
  });
});
