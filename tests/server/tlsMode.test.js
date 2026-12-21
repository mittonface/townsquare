// @vitest-environment node
// The TLS mode (#320): TLS=on with TLS_CERT/TLS_KEY, TLS=off for plain HTTP
// behind a TLS-terminating proxy (every production rule kept), and the
// startup errors and summary (server/config.js, server/index.js).
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { spawn } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createTestDatabase, describeDb } from "./db/helpers.js";
import {
  PASSWORD,
  startAccountsServer,
  uniqueEmail,
} from "./accounts/helpers.js";

const require = createRequire(import.meta.url);
const { loadConfig, startupSummary } = require("../../server/config.js");

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

const readFile = (file) => `contents of ${file}`;
const production = {
  NODE_ENV: "production",
  ALLOWED_ORIGINS: "https://play.example.com",
};

describe("TLS mode", () => {
  it("TLS=on reads TLS_CERT and TLS_KEY", () => {
    const config = loadConfig(
      { ...production, TLS: "on", TLS_CERT: "/c.pem", TLS_KEY: "/k.pem" },
      { readFile },
    );
    expect(config.tlsMode).toBe("on");
    expect(config.tls).toEqual({
      cert: "contents of /c.pem",
      key: "contents of /k.pem",
    });
  });

  it("is on when TLS_CERT and TLS_KEY are set without TLS (the Docker image's ALB hop)", () => {
    const config = loadConfig(
      { ...production, TLS_CERT: "/c.pem", TLS_KEY: "/k.pem" },
      { readFile },
    );
    expect(config.tlsMode).toBe("on");
    expect(config.tls.cert).toBe("contents of /c.pem");
  });

  it("TLS=on without certificate files is a clear startup error", () => {
    expect(() =>
      loadConfig({ ...production, TLS: "on" }, { readFile }),
    ).toThrow(/TLS=on needs TLS_CERT and TLS_KEY/);
  });

  it("refuses TLS_CERT without TLS_KEY", () => {
    expect(() =>
      loadConfig({ ...production, TLS_CERT: "/c.pem" }, { readFile }),
    ).toThrow(/TLS_CERT and TLS_KEY must be set together/);
  });

  it("names the file it cannot read", () => {
    const failing = () => {
      throw new Error("ENOENT: no such file");
    };
    expect(() =>
      loadConfig(
        { ...production, TLS_CERT: "/nope.pem", TLS_KEY: "/k.pem" },
        { readFile: failing },
      ),
    ).toThrow(/TLS_CERT: cannot read "\/nope.pem"/);
  });

  it("outside development, refuses to start with no TLS mode, and says how to set one", () => {
    for (const env of [production, {}, { NODE_ENV: "test" }]) {
      expect(() => loadConfig(env, { readFile })).toThrow(
        /No TLS mode configured.*TLS=off.*TRUST_PROXY.*TLS=on/,
      );
    }
  });

  it("never falls back to a hard-coded certificate path", () => {
    const read = [];
    expect(() =>
      loadConfig(production, {
        readFile: (file) => read.push(file),
      }),
    ).toThrow();
    expect(read).toEqual([]);
  });

  it("is off in development without certificates", () => {
    const config = loadConfig({ NODE_ENV: "development" }, { readFile });
    expect(config.tlsMode).toBe("off");
    expect(config.tls).toBeUndefined();
  });

  it("TLS=off refuses certificate files (a contradiction)", () => {
    expect(() =>
      loadConfig(
        { ...production, TLS: "off", TLS_CERT: "/c.pem", TLS_KEY: "/k.pem" },
        { readFile },
      ),
    ).toThrow(/TLS=off serves plain HTTP: unset TLS_CERT and TLS_KEY/);
  });

  it("rejects any other value", () => {
    for (const TLS of ["yes", "OFF", "files", "1"]) {
      expect(() => loadConfig({ ...production, TLS }, { readFile })).toThrow(
        /TLS must be "on" or "off"/,
      );
    }
  });

  describe("NODE_ENV=production TLS=off", () => {
    const env = { ...production, TLS: "off", TRUST_PROXY: "1" };

    it("serves plain HTTP with Secure cookies", () => {
      const config = loadConfig(env, { readFile });
      expect(config.tlsMode).toBe("off");
      expect(config.tls).toBeUndefined();
      expect(config.accounts.insecureCookies).toBe(false);
      expect(config.accounts.trustProxy).toBe(1);
    });

    it("still requires ALLOWED_ORIGINS", () => {
      expect(() =>
        loadConfig({ NODE_ENV: "production", TLS: "off" }, { readFile }),
      ).toThrow(/ALLOWED_ORIGINS must be set in production/);
    });

    it("still refuses SANDBOX_ACCOUNTS=*", () => {
      expect(() =>
        loadConfig({ ...env, SANDBOX_ACCOUNTS: "*" }, { readFile }),
      ).toThrow(/development only/);
    });
  });
});

describe("startupSummary", () => {
  it("summarises the mode, the app and the origins, and nothing secret", () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ts-static-"));
    fs.writeFileSync(path.join(dir, "index.html"), "<!doctype html>");
    const env = {
      ...production,
      TLS: "off",
      TRUST_PROXY: "1",
      STATIC_DIR: dir,
      DATABASE_URL: "postgres://user:secret@db/townsquare",
      METRICS_TOKEN: "metrics-secret",
    };
    const { summary, warnings } = startupSummary(
      loadConfig(env, { readFile }),
      env,
    );
    expect(summary).toEqual({
      nodeEnv: "production",
      port: 8001,
      tls: "off",
      secureCookies: true,
      trustProxy: 1,
      allowedOrigins: ["https://play.example.com"],
      staticDir: path.resolve(dir),
      accounts: true,
      voice: false,
      resetEmails: "off",
      avatars: "off",
      sandboxAccounts: 0,
      metrics: true,
    });
    expect(JSON.stringify(summary)).not.toMatch(/secret/);
    expect(warnings).toEqual([]);
    fs.rmSync(dir, { recursive: true });
  });

  it("names the optional features: avatars, sandbox accounts, metrics (#326)", () => {
    const summaryOf = (extra) => {
      const env = { ...production, TLS: "off", TRUST_PROXY: "1", ...extra };
      return startupSummary(loadConfig(env, { readFile }), env).summary;
    };
    expect(summaryOf({ AVATAR_BUCKET: "b" }).avatars).toBe("s3");
    expect(summaryOf({ AVATAR_DIR: "/data/avatars" }).avatars).toBe("dir");
    expect(summaryOf({}).avatars).toBe("off");
    expect(summaryOf({ SANDBOX_ACCOUNTS: "a, b c,a" }).sandboxAccounts).toBe(3);
    expect(summaryOf({ SANDBOX_ACCOUNTS: "none" }).sandboxAccounts).toBe(0);
    const dev = { NODE_ENV: "development" };
    expect(startupSummary(loadConfig(dev), dev).summary).toMatchObject({
      sandboxAccounts: "*",
      avatars: "dir",
      metrics: false,
    });
  });

  it("warns when TLS=off outside development trusts no proxy", () => {
    const env = { ...production, TLS: "off", DATABASE_URL: "postgres://db" };
    const { warnings } = startupSummary(loadConfig(env, { readFile }), env);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/TRUST_PROXY/);
  });

  it("warns when production has no DATABASE_URL (#326)", () => {
    const env = { ...production, TLS: "off", TRUST_PROXY: "1" };
    const { warnings } = startupSummary(loadConfig(env, { readFile }), env);
    expect(warnings).toEqual([
      expect.stringMatching(
        /^DATABASE_URL is not set: no accounts, so no live games/,
      ),
    ]);
  });

  it("does not warn in development, or with TLS on", () => {
    const dev = { NODE_ENV: "development" };
    expect(startupSummary(loadConfig(dev), dev).warnings).toEqual([]);
    const on = {
      ...production,
      TLS_CERT: "/c",
      TLS_KEY: "/k",
      DATABASE_URL: "postgres://db",
    };
    expect(startupSummary(loadConfig(on, { readFile }), on).warnings).toEqual(
      [],
    );
  });

  it("reports every problem at once, not only the first (#326)", () => {
    let error;
    try {
      loadConfig(
        {
          NODE_ENV: "production",
          TLS: "maybe",
          PORT: "x",
          SANDBOX_ACCOUNTS: "*",
          LIVEKIT_URL: "wss://lk.example.com",
        },
        { readFile },
      );
    } catch (e) {
      error = e;
    }
    expect(error.name).toBe("ConfigError");
    expect(error.problems).toEqual([
      expect.stringMatching(/ALLOWED_ORIGINS must be set/),
      expect.stringMatching(/TLS must be "on" or "off"/),
      expect.stringMatching(/PORT must be a non-negative number/),
      expect.stringMatching(/SANDBOX_ACCOUNTS=\* is for development only/),
      expect.stringMatching(
        /LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET/,
      ),
    ]);
    expect(error.message).toMatch(/^5 configuration problems: /);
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

describe("server/index.js with NODE_ENV=production TLS=off", () => {
  it("serves plain HTTP and logs its configuration", async () => {
    const port = await getFreePort();
    const proc = spawn(process.execPath, ["server/index.js"], {
      cwd: ROOT,
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "production",
        TLS: "off",
        TRUST_PROXY: "1",
        ALLOWED_ORIGINS: "https://play.example.com",
        PORT: String(port),
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    proc.stdout.on("data", (d) => (stdout += d));
    proc.stderr.on("data", (d) => (stderr += d));
    const exited = new Promise((resolve) => proc.once("exit", resolve));
    try {
      const deadline = Date.now() + 10000;
      let res;
      while (!res) {
        res = await fetch(`http://127.0.0.1:${port}/healthz`).catch(() => null);
        if (!res && Date.now() > deadline) {
          throw new Error(`server did not start: ${stderr}`);
        }
        if (!res) await new Promise((r) => setTimeout(r, 25));
      }
      expect(res.status).toBe(200);
      const records = stdout
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      const configuration = records.find((r) => r.msg === "configuration");
      expect(configuration).toMatchObject({
        level: "info",
        nodeEnv: "production",
        tls: "off",
        secureCookies: true,
        allowedOrigins: ["https://play.example.com"],
        staticDir: null,
      });
      proc.kill("SIGTERM");
      expect(await exited).toBe(0);
    } finally {
      proc.kill("SIGKILL");
    }
  });

  it("exits with a clear error when no TLS mode is set", async () => {
    const proc = spawn(process.execPath, ["server/index.js"], {
      cwd: ROOT,
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "production",
        ALLOWED_ORIGINS: "https://play.example.com",
        PORT: "0",
      },
      stdio: ["ignore", "ignore", "pipe"],
    });
    let stderr = "";
    proc.stderr.on("data", (d) => (stderr += d));
    const code = await new Promise((resolve) => proc.once("exit", resolve));
    expect(code).toBe(1);
    expect(stderr).toMatch(/No TLS mode configured/);
  });
});

describeDb("Secure cookies with TLS=off in production (#320)", () => {
  let db;
  let server;
  beforeAll(async () => {
    db = await createTestDatabase();
    const config = loadConfig(
      { ...production, TLS: "off", TRUST_PROXY: "1" },
      { readFile },
    );
    // what index.js passes createServer: plain HTTP, the production cookie
    server = await startAccountsServer(db, {
      insecureCookies: config.accounts.insecureCookies,
    });
  });
  afterAll(async () => {
    await server?.stop();
    await db?.drop();
  });

  it("sets the Secure __Host- cookie over plain HTTP, even for localhost", async () => {
    for (const host of [`localhost:${server.port}`, "play.example.com"]) {
      const res = await server.api("POST", "/api/register", {
        body: { email: uniqueEmail(), password: PASSWORD, displayName: "P" },
        headers: { Host: host, "X-Forwarded-Proto": "https" },
      });
      expect(res.status).toBe(201);
      expect(res.cookies[0].name).toBe("__Host-ts_session");
      expect(res.cookies[0].attributes.secure).toBe(true);
      expect(res.cookies[0].attributes.path).toBe("/");
    }
  });
});
