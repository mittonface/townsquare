// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { createRequire } from "node:module";
import { startServer } from "./helpers.js";
import { startV2Server } from "./v2/helpers.js";

const require = createRequire(import.meta.url);
const { loadConfig } = require("../../server/config.js");

const TOKEN = "s3cret-metrics-token";

describe("with a metrics token", () => {
  let server;
  beforeAll(async () => {
    server = await startV2Server({ metrics: { token: TOKEN } });
  });
  afterAll(async () => {
    await server?.stop();
  });

  const get = (path, headers = {}) =>
    fetch(`http://127.0.0.1:${server.port}${path}`, { headers });

  it("serves metrics at /metrics with the bearer token", async () => {
    const st = await server.join("httpgame", "storyteller");
    await st.must({ type: "addSeats", count: 1 });
    const res = await get("/metrics", { Authorization: `Bearer ${TOKEN}` });
    expect(res.status).toBe(200);
    const body = await res.text();
    expect(body).toMatch(/^players_concurrent\{app="clocktower-online"\} 1$/m);
    expect(body).toMatch(/^sessions_concurrent\{app="clocktower-online"\} 1$/m);
    expect(body).toMatch(/^commands_applied\{app="clocktower-online"\} 1$/m);
    expect(body).toMatch(
      /^bytes_outgoing\{type="view",app="clocktower-online"\} [1-9]\d*$/m,
    );
  });

  it("does not expose session names", async () => {
    await server.join("secretgame", "storyteller");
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

  it.each(["/", "/foo", "/metrics/extra", "/v2/game"])(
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
