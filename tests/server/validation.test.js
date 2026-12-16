// @vitest-environment node
import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  createOriginCheck,
  parseConnectionUrl,
  parseMessage,
} = require("../../server/validation.js");
const { loadConfig } = require("../../server/config.js");

describe("createOriginCheck", () => {
  const check = createOriginCheck();

  it.each([
    "http://localhost",
    "http://localhost:8080",
    "https://someone.github.io",
    "https://clocktower.live",
    "https://CLOCKTOWER.LIVE",
  ])("accepts %s by default", (origin) => {
    expect(check(origin)).toBe(true);
  });

  it.each([
    undefined,
    "",
    "null",
    "not a url",
    "https://clocktower.live.evil.com",
    "https://a.b.github.io",
    "https://github.io",
    "file://localhost",
  ])("rejects %s by default", (origin) => {
    expect(check(origin)).toBe(false);
  });

  it("escapes regex characters in patterns", () => {
    expect(createOriginCheck(["a.b"])("https://axb")).toBe(false);
  });
});

describe("parseConnectionUrl", () => {
  it("parses channel, player id and secret", () => {
    expect(parseConnectionUrl("/MyGame1/__s_abc-_?secret=xyz")).toEqual({
      channel: "mygame1",
      playerId: "__s_abc-_",
      secret: "xyz",
    });
  });

  it("decodes percent-encoded parts", () => {
    expect(parseConnectionUrl("/game/ho%73t")).toMatchObject({
      playerId: "host",
    });
  });

  it.each([
    "/",
    "/game",
    "/game/",
    "/game/host/extra",
    "//host",
    "/game%2Fx/host",
    "/game/%E0%A4%A",
    "/abcdefghijk/host",
  ])("rejects %s", (url) => {
    expect(parseConnectionUrl(url)).toBe(null);
  });
});

describe("parseMessage", () => {
  it("returns [command, params]", () => {
    expect(parseMessage('["gs", {"a": 1}]')).toEqual(["gs", { a: 1 }]);
    expect(parseMessage('["bye"]')).toEqual(["bye"]);
  });

  it.each(["", "{", "null", "[]", '[""]', "[null, 1]", '{"0":"gs"}'])(
    "rejects %s",
    (text) => {
      expect(parseMessage(text)).toBe(null);
    },
  );
});

describe("loadConfig input settings", () => {
  const env = { NODE_ENV: "development" };

  it("splits ALLOWED_ORIGINS on commas", () => {
    expect(
      loadConfig({ ...env, ALLOWED_ORIGINS: " a.com, *.b.org ,," })
        .allowedOrigins,
    ).toEqual(["a.com", "*.b.org"]);
  });

  it("leaves the defaults to createServer when unset", () => {
    const config = loadConfig(env);
    expect(config.allowedOrigins).toBe(undefined);
    expect(config.maxPayload).toBe(undefined);
  });

  it("reads MAX_PAYLOAD", () => {
    expect(loadConfig({ ...env, MAX_PAYLOAD: "2048" }).maxPayload).toBe(2048);
  });
});
