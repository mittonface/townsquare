// Pure parts of the /v2 protocol: message and URL parsing, and credentials.
import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { makeMember } from "./helpers";

const require = createRequire(import.meta.url);
const { parseClientMessage } = require("../../../engine/protocol.ts");
const { parseV2Url } = require("../../../server/validation.js");
const { verifyMember } = require("../../../server/identity.js");

const parse = (msg) => parseClientMessage(JSON.stringify(msg));

describe("parseClientMessage", () => {
  it("accepts a join and cleans the name", async () => {
    const m = await makeMember();
    expect(
      parse({
        t: "join",
        member: { ...m, name: `  ${"x".repeat(50)} ` },
        as: "player",
      }),
    ).toEqual({
      t: "join",
      member: { ...m, name: "x".repeat(40) },
      as: "player",
    });
  });

  it("rejects bad joins", async () => {
    const m = await makeMember();
    for (const bad of [
      { t: "join", member: m, as: "host" },
      { t: "join", member: { ...m, id: "host" }, as: "player" },
      { t: "join", member: { ...m, secret: "" }, as: "player" },
      { t: "join", member: { ...m, name: 5 }, as: "player" },
      { t: "join", as: "player" },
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

describe("verifyMember", () => {
  it("accepts the client's id scheme and rejects others", async () => {
    const m = await makeMember();
    const other = await makeMember();
    expect(verifyMember(m.id, m.secret)).toBe(true);
    expect(verifyMember(m.id, other.secret)).toBe(false);
    expect(verifyMember(m.id, "")).toBe(false);
    expect(verifyMember("short", m.secret)).toBe(false);
  });
});
