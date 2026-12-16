// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createRequire } from "node:module";
import { startServer } from "./helpers.js";

const require = createRequire(import.meta.url);
const { loadConfig } = require("../../server/config.js");

const TOKEN = "s3cret-metrics-token";

describe("with a metrics token", () => {
  let server;
  beforeAll(async () => {
    server = await startServer({ metrics: { token: TOKEN } });
  });
  afterAll(async () => {
    await server?.stop();
  });

  const get = (path, headers = {}) =>
    fetch(`${server.httpUrl}${path}`, { headers });

  it("serves metrics at /metrics with the bearer token", async () => {
    await server.connect("httpchan", "alice");
    const res = await get("/metrics", { Authorization: `Bearer ${TOKEN}` });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toMatch(/^players_concurrent\{app="clocktower-online"\} 1$/m);
    expect(body).toMatch(/^channels_concurrent\{app="clocktower-online"\} 1$/m);
  });

  it("does not expose channel names", async () => {
    await server.connect("secretgame", "alice");
    const res = await get("/metrics", { Authorization: `Bearer ${TOKEN}` });
    expect(await res.text()).not.toMatch(/secretgame/);
  });

  it.each([
    ["no", {}],
    ["a wrong", { Authorization: "Bearer nope" }],
    ["a non-bearer", { Authorization: `Basic ${TOKEN}` }],
  ])("returns 401 for %s token", async (_, headers) => {
    const res = await get("/metrics", headers);
    expect(res.status).toBe(401);
    expect(await res.text()).toBe("");
  });

  it.each(["/", "/foo", "/metrics/extra", "/channel/host"])(
    "returns 404 for %s",
    async (path) => {
      const res = await get(path, { Authorization: `Bearer ${TOKEN}` });
      expect(res.status).toBe(404);
      expect(await res.text()).toBe("");
    },
  );

  it("still serves /healthz without a token", async () => {
    expect((await get("/healthz")).status).toBe(200);
  });
});

describe("without a metrics token", () => {
  it("returns 404 for /metrics", async () => {
    const server = await startServer();
    const res = await fetch(`${server.httpUrl}/metrics`, {
      headers: { Authorization: "Bearer undefined" },
    });
    expect(res.status).toBe(404);
    await server.stop();
  });
});

describe("METRICS_TOKEN", () => {
  const env = { NODE_ENV: "development" };

  it("enables metrics when set", () => {
    expect(loadConfig({ ...env, METRICS_TOKEN: "t" }).metrics).toEqual({
      token: "t",
    });
  });

  it("leaves metrics off when unset", () => {
    expect(loadConfig(env).metrics).toBe(undefined);
  });
});
