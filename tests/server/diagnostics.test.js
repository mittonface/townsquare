// @vitest-environment node
// Warnings only the first requests reveal (#326, server/diagnostics.js): a
// proxy TRUST_PROXY doesn't count, and the site missing from ALLOWED_ORIGINS.
import { afterEach, describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import WebSocket from "ws";

const require = createRequire(import.meta.url);
const { createRequestDiagnostics } = require("../../server/diagnostics.js");
const { createServer } = require("../../server/server.js");

function capture() {
  const warnings = [];
  const noop = () => {};
  return {
    warnings,
    logger: {
      debug: noop,
      info: noop,
      error: noop,
      warn: (msg, fields) => warnings.push({ msg, ...fields }),
    },
  };
}

const req = (headers) => ({ headers });

describe("createRequestDiagnostics", () => {
  // the site and nothing else (validation.js matches ALLOWED_ORIGINS)
  const isAllowedOrigin = (origin) => origin === "https://play.example.com";

  it("warns once when X-Forwarded-For arrives with TRUST_PROXY=0", () => {
    const { logger, warnings } = capture();
    const observe = createRequestDiagnostics({
      trustProxy: 0,
      isAllowedOrigin,
      logger,
    });
    observe(req({}));
    expect(warnings).toEqual([]);
    observe(req({ "x-forwarded-for": "203.0.113.9" }));
    observe(req({ "x-forwarded-for": "203.0.113.10" }));
    expect(warnings).toEqual([
      {
        msg: expect.stringMatching(
          /X-Forwarded-For arrived but TRUST_PROXY is 0.*Set TRUST_PROXY/,
        ),
      },
    ]);
  });

  it("doesn't warn about X-Forwarded-For when TRUST_PROXY counts proxies", () => {
    const { logger, warnings } = capture();
    const observe = createRequestDiagnostics({
      trustProxy: 1,
      isAllowedOrigin,
      logger,
    });
    observe(req({ "x-forwarded-for": "203.0.113.9" }));
    expect(warnings).toEqual([]);
  });

  it("warns when the first request with an Origin comes from a page not allowed", () => {
    const { logger, warnings } = capture();
    const observe = createRequestDiagnostics({
      trustProxy: 1,
      isAllowedOrigin,
      logger,
    });
    // no Origin (a health check, a same-origin GET): not decided yet
    observe(req({}));
    observe(req({ origin: "https://www.play.example.com" }));
    observe(req({ origin: "https://other.example.com" }));
    expect(warnings).toEqual([
      {
        msg: expect.stringMatching(/ALLOWED_ORIGINS doesn't allow/),
        origin: "https://www.play.example.com",
      },
    ]);
  });

  it("stays quiet when the first Origin is allowed, whatever comes later", () => {
    const { logger, warnings } = capture();
    const observe = createRequestDiagnostics({
      trustProxy: 1,
      isAllowedOrigin,
      logger,
    });
    observe(req({ origin: "https://play.example.com" }));
    observe(req({ origin: "https://evil.example.net" }));
    expect(warnings).toEqual([]);
  });
});

describe("the server's request diagnostics", () => {
  let server;
  afterEach(async () => {
    await server?.close();
    server = undefined;
  });

  it("warns from HTTP requests and WebSocket upgrades", async () => {
    const { logger, warnings } = capture();
    server = await createServer({
      port: 0,
      allowedOrigins: ["play.example.com"],
      logger,
      accounts: { trustProxy: 0 },
    });
    const res = await fetch(`http://127.0.0.1:${server.port}/healthz`, {
      headers: { "X-Forwarded-For": "203.0.113.9" },
    });
    expect(res.status).toBe(200);
    const ws = new WebSocket(`ws://127.0.0.1:${server.port}/v2/abc`, {
      origin: "https://localhost:8443",
    });
    await new Promise((resolve) => ws.on("error", resolve));
    expect(warnings.map((w) => w.msg)).toEqual([
      expect.stringMatching(/TRUST_PROXY is 0/),
      expect.stringMatching(/ALLOWED_ORIGINS doesn't allow/),
    ]);
    expect(warnings[1].origin).toBe("https://localhost:8443");
  });
});
