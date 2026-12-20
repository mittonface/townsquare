// Pure parts of the /v2 protocol: message and URL parsing.
import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { parseClientMessage } = require("../../../engine/protocol.ts");
const { parseV2Url } = require("../../../server/validation.js");

const parse = (msg) => parseClientMessage(JSON.stringify(msg));

describe("parseClientMessage", () => {
  it("accepts a join with only a role", () => {
    for (const as of ["storyteller", "player", "spectator"]) {
      expect(parse({ t: "join", as })).toEqual({ t: "join", as });
    }
  });

  it("accepts Host only from a storyteller (#281)", () => {
    expect(parse({ t: "join", as: "storyteller", host: true })).toEqual({
      t: "join",
      as: "storyteller",
      host: true,
    });
    expect(
      parse({ t: "join", as: "storyteller", host: true, sandbox: true }),
    ).toEqual({ t: "join", as: "storyteller", host: true, sandbox: true });
    for (const bad of [
      { t: "join", as: "player", host: true },
      { t: "join", as: "spectator", host: true },
      { t: "join", as: "storyteller", host: false },
      { t: "join", as: "storyteller", host: "yes" },
    ]) {
      expect(parse(bad)).toBeNull();
    }
  });

  it("rejects bad joins, and any that name a member (ADR 0002)", () => {
    for (const bad of [
      { t: "join", as: "host" },
      { t: "join" },
      { t: "join", as: "player", member: { id: "someone-else" } },
      { t: "join", as: "player", id: "someone-else" },
      { t: "join", as: "player", name: "Mallory" },
      { t: "join", as: "player", member: { id: "x", secret: "y", name: "z" } },
    ]) {
      expect(parse(bad)).toBeNull();
    }
  });

  it("accepts commands with a string type and a short id", () => {
    expect(
      parse({ t: "command", id: 7, command: { type: "stepDown" } }),
    ).toEqual({
      t: "command",
      id: 7,
      command: { type: "stepDown" },
    });
    for (const bad of [
      { t: "command", command: { type: "x" } },
      { t: "command", id: "x".repeat(65), command: { type: "x" } },
      { t: "command", id: 1, command: { kind: "x" } },
      { t: "command", id: 1, command: ["x"] },
    ]) {
      expect(parse(bad)).toBeNull();
    }
  });

  it("rejects non-objects and unknown types", () => {
    expect(parseClientMessage("[1]")).toBeNull();
    expect(parseClientMessage("nope")).toBeNull();
    expect(parse({ t: "view" })).toBeNull();
    expect(parse({ t: "ping" })).toEqual({ t: "ping" });
  });

  it("accepts a voiceToken request with an id, and nothing else from it", () => {
    expect(parse({ t: "voiceToken", id: 7 })).toEqual({
      t: "voiceToken",
      id: 7,
    });
    expect(parse({ t: "voiceToken", id: "a", identity: "x" })).toEqual({
      t: "voiceToken",
      id: "a",
    });
    expect(parse({ t: "voiceToken" })).toBeNull();
    expect(parse({ t: "voiceToken", id: {} })).toBeNull();
    // the Wraith's hidden connection (#395)
    expect(parse({ t: "voiceToken", id: 8, peek: true })).toEqual({
      t: "voiceToken",
      id: 8,
      peek: true,
    });
    expect(parse({ t: "voiceToken", id: 8, peek: false })).toBeNull();
    expect(parse({ t: "voiceToken", id: 8, peek: "yes" })).toBeNull();
  });
});

describe("parseV2Url", () => {
  it("matches /v2/<session> only", () => {
    expect(parseV2Url("/v2/Game1")).toEqual({ session: "game1" });
    expect(parseV2Url("/v2/")).toBeNull();
    expect(parseV2Url("/v2/a/b")).toBeNull();
    expect(parseV2Url("/v2/not-valid!")).toBeNull();
    // the old relay's /<channel>/<playerId>
    expect(parseV2Url("/chan/host")).toBeNull();
  });

  it.each([
    "/",
    "/v2",
    "/game",
    "//game",
    "/v3/game",
    "/v2/game%2Fx",
    "/v2/%E0%A4%A",
    "/v2/abcdefghijk",
  ])("rejects %s", (url) => {
    expect(parseV2Url(url)).toBeNull();
  });

  it("decodes percent-encoded names and ignores the query", () => {
    expect(parseV2Url("/v2/ga%6De?x=1")).toEqual({ session: "game" });
  });
});

describe("sandbox messages (#248)", () => {
  it("accepts a join asking for a sandbox, and nothing else in it", () => {
    expect(parse({ t: "join", as: "storyteller", sandbox: true })).toEqual({
      t: "join",
      as: "storyteller",
      sandbox: true,
    });
    for (const sandbox of [false, 1, "yes", null]) {
      expect(parse({ t: "join", as: "storyteller", sandbox })).toBeNull();
    }
  });

  it("accepts the sandbox actions", () => {
    for (const action of [
      { kind: "addBots", count: 1 },
      { kind: "addBots", count: 20 },
      { kind: "command", bot: "bot-x", command: { type: "claimSeat" } },
      { kind: "connect", bot: "bot-x", connected: false },
      { kind: "remove", bot: "bot-x" },
      { kind: "viewAs", bot: "bot-x" },
      { kind: "viewAs", bot: null },
    ]) {
      expect(parse({ t: "sandbox", id: 1, action })).toEqual({
        t: "sandbox",
        id: 1,
        action,
      });
    }
  });

  it("refuses malformed sandbox actions", () => {
    for (const action of [
      undefined,
      "addBots",
      { kind: "addBots", count: 0 },
      { kind: "addBots", count: 21 },
      { kind: "addBots", count: 1.5 },
      { kind: "command", bot: "bot-x" },
      { kind: "command", bot: "bot-x", command: { kind: "x" } },
      { kind: "command", bot: "", command: { type: "x" } },
      { kind: "connect", bot: "bot-x" },
      { kind: "remove", bot: 7 },
      { kind: "viewAs" },
      { kind: "viewAs", bot: "x".repeat(65) },
      { kind: "promote", bot: "bot-x" },
    ]) {
      expect(parse({ t: "sandbox", id: 1, action })).toBeNull();
    }
    expect(
      parse({ t: "sandbox", action: { kind: "remove", bot: "b" } }),
    ).toBeNull();
  });
});
