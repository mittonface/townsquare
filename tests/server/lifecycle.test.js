// @vitest-environment node
import { describe, it, expect } from "vitest";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { startServer } from "./helpers.js";

const require = createRequire(import.meta.url);
const { loadConfig } = require("../../server/config.js");

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

describe("createServer", () => {
  it("listens on a free port when given port 0", async () => {
    const a = await startServer();
    const b = await startServer();
    expect(a.port).toBeGreaterThan(0);
    expect(b.port).not.toBe(a.port);
    await Promise.all([a.stop(), b.stop()]);
  });

  it("answers /healthz with 200", async () => {
    const server = await startServer();
    const res = await fetch(`${server.httpUrl}/healthz`);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ status: "ok" });
    await server.stop();
  });

  it("close() closes open sockets with 1001 so clients reconnect", async () => {
    const server = await startServer();
    const a = await server.connect("life1");
    await server.close();
    const { code } = await a.closed;
    expect(code).toBe(1001);
    await expect(fetch(`${server.httpUrl}/healthz`)).rejects.toThrow();
  });
});

describe("loadConfig", () => {
  const readFile = (p) => `contents of ${p}`;

  it("defaults to port 8001 with the Let's Encrypt certificate", () => {
    const config = loadConfig({}, { readFile });
    expect(config.port).toBe(8001);
    expect(config.tls).toEqual({
      cert: "contents of /etc/letsencrypt/live/clocktower.live/fullchain.pem",
      key: "contents of /etc/letsencrypt/live/clocktower.live/privkey.pem",
    });
  });

  it("uses no TLS in development unless certificates are given", () => {
    expect(loadConfig({ NODE_ENV: "development" }, { readFile }).tls).toBe(
      undefined,
    );
  });

  it("reads TLS_CERT and TLS_KEY when set", () => {
    const config = loadConfig(
      { NODE_ENV: "development", TLS_CERT: "/c.pem", TLS_KEY: "/k.pem" },
      { readFile },
    );
    expect(config.tls).toEqual({
      cert: "contents of /c.pem",
      key: "contents of /k.pem",
    });
  });

  it("refuses TLS_CERT without TLS_KEY", () => {
    expect(() => loadConfig({ TLS_CERT: "/c.pem" }, { readFile })).toThrow(
      /TLS_CERT and TLS_KEY/,
    );
  });

  it("reads PORT and PING_INTERVAL in every environment", () => {
    const config = loadConfig(
      { PORT: "9000", PING_INTERVAL: "5000" },
      { readFile },
    );
    expect(config.port).toBe(9000);
    expect(config.pingInterval).toBe(5000);
  });

  it("reads SESSION_TTL, leaving the default when unset", () => {
    expect(loadConfig({ SESSION_TTL: "60000" }, { readFile }).sessionTtl).toBe(
      60000,
    );
    expect(loadConfig({}, { readFile }).sessionTtl).toBeUndefined();
  });

  it("reads SESSION_SWEEP_MS and STARTUP_GRACE_MS, leaving the defaults when unset", () => {
    const config = loadConfig(
      { SESSION_SWEEP_MS: "1000", STARTUP_GRACE_MS: "0" },
      { readFile },
    );
    expect(config.sessionSweepInterval).toBe(1000);
    expect(config.startupGrace).toBe(0);
    const defaults = loadConfig({}, { readFile });
    expect(defaults.sessionSweepInterval).toBeUndefined();
    expect(defaults.startupGrace).toBeUndefined();
  });

  it("reads STORYTELLER_GRACE_MS, leaving the default when unset", () => {
    const config = loadConfig({ STORYTELLER_GRACE_MS: "2000" }, { readFile });
    expect(config.storytellerGrace).toBe(2000);
    expect(loadConfig({}, { readFile }).storytellerGrace).toBeUndefined();
  });

  it("rejects a non-numeric PORT", () => {
    expect(() => loadConfig({ PORT: "abc" }, { readFile })).toThrow(/PORT/);
  });
});

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

describe("server/index.js", () => {
  it("starts from env vars and exits cleanly on SIGTERM", async () => {
    const port = await getFreePort();
    const proc = spawn(process.execPath, ["server/index.js"], {
      cwd: ROOT,
      env: { ...process.env, NODE_ENV: "development", PORT: String(port) },
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    proc.stderr.on("data", (d) => (stderr += d));
    const exited = new Promise((resolve) => proc.once("exit", resolve));
    try {
      const deadline = Date.now() + 5000;
      let res;
      while (!res) {
        res = await fetch(`http://127.0.0.1:${port}/healthz`).catch(() => null);
        if (!res && Date.now() > deadline) {
          throw new Error(`server did not start: ${stderr}`);
        }
        if (!res) await new Promise((r) => setTimeout(r, 25));
      }
      expect(res.status).toBe(200);
      proc.kill("SIGTERM");
      expect(await exited).toBe(0);
    } finally {
      proc.kill("SIGKILL");
    }
  });
});
