// @vitest-environment node
// `node index.js --check-config` (#326, server/checkConfig.js): every
// problem at once, each with a fix, and the exit code.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { createTestDatabase, describeDb } from "./db/helpers.js";

const require = createRequire(import.meta.url);
const {
  checkConfig,
  formatReport,
  localReferences,
} = require("../../server/checkConfig.js");

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);

const production = {
  NODE_ENV: "production",
  TLS: "off",
  TRUST_PROXY: "1",
  ALLOWED_ORIGINS: "https://play.example.com",
};
const voiceEnv = {
  LIVEKIT_URL: "wss://lk.example.com",
  LIVEKIT_API_KEY: "key",
  LIVEKIT_API_SECRET: "secret-value",
};

const byCheck = (report, check) =>
  report.results.filter((r) => r.check === check);

/** A port nothing listens on. */
function closedPort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

/** A built app in a temporary directory. */
function staticDir(index, files = []) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ts-check-"));
  fs.writeFileSync(path.join(dir, "index.html"), index);
  for (const file of files) {
    fs.mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    fs.writeFileSync(path.join(dir, file), "x");
  }
  return dir;
}

describe("checkConfig: settings", () => {
  it("reports every problem start would refuse, and fails", async () => {
    const report = await checkConfig({
      NODE_ENV: "production",
      PORT: "nope",
      SANDBOX_ACCOUNTS: "*",
      LIVEKIT_API_KEY: "only the key",
    });
    const settings = byCheck(report, "settings");
    expect(settings.map((r) => r.status)).toEqual([
      "error",
      "error",
      "error",
      "error",
      "error",
    ]);
    expect(settings.map((r) => r.message)).toEqual([
      expect.stringMatching(/ALLOWED_ORIGINS must be set/),
      expect.stringMatching(/No TLS mode configured\. Set TLS=off/),
      expect.stringMatching(/PORT must be a non-negative number/),
      expect.stringMatching(/SANDBOX_ACCOUNTS=\*/),
      expect.stringMatching(/must be set together/),
    ]);
    expect(report.errors).toBe(5);
    // the checks that need the settings say so instead of guessing
    expect(byCheck(report, "voice")[0]).toMatchObject({ status: "skip" });
    expect(byCheck(report, "avatars")[0]).toMatchObject({ status: "skip" });
  });

  it("summarises good settings, never a secret, and passes", async () => {
    const report = await checkConfig({
      ...production,
      METRICS_TOKEN: "metrics-secret",
      DATABASE_URL: "",
    });
    const [ok, ...warnings] = byCheck(report, "settings");
    expect(ok.status).toBe("ok");
    expect(ok.message).toMatch(
      /NODE_ENV=production, TLS=off, TRUST_PROXY=1, ALLOWED_ORIGINS=https:\/\/play\.example\.com; accounts off, voice off, avatars off, reset emails off, sandbox accounts 0, metrics on/,
    );
    // startupSummary's warnings: production without a database
    expect(warnings).toEqual([
      expect.objectContaining({
        status: "warn",
        message: expect.stringMatching(/DATABASE_URL is not set/),
      }),
    ]);
    expect(report.errors).toBe(0);
    expect(JSON.stringify(report)).not.toMatch(/secret/);
  });
});

describe("checkConfig: the static app", () => {
  it("lists the files index.html loads from its own origin", () => {
    expect(
      localReferences(`<!doctype html>
        <link rel="icon" href="/favicon.ico">
        <link rel="manifest" href='/manifest.webmanifest?v=1'>
        <script type="module" crossorigin src="/assets/index-abc.js"></script>
        <link rel="stylesheet" href="/assets/index-def.css">
        <a href="/">home</a>
        <link href="https://fonts.example.com/x.css" rel="stylesheet">
        <script src="//cdn.example.com/x.js"></script>`),
    ).toEqual([
      "/favicon.ico",
      "/manifest.webmanifest",
      "/assets/index-abc.js",
      "/assets/index-def.css",
    ]);
  });

  it("passes a complete build", async () => {
    const dir = staticDir('<script src="/assets/a.js"></script>', [
      "assets/a.js",
    ]);
    const report = await checkConfig({ ...production, STATIC_DIR: dir });
    expect(byCheck(report, "static app")).toEqual([
      expect.objectContaining({ status: "ok" }),
    ]);
    fs.rmSync(dir, { recursive: true });
  });

  it("fails a build missing the files index.html loads", async () => {
    const dir = staticDir(
      '<script src="/assets/a.js"></script><link href="/assets/b.css">',
      ["assets/b.css"],
    );
    const report = await checkConfig({ ...production, STATIC_DIR: dir });
    const [result] = byCheck(report, "static app");
    expect(result.status).toBe("error");
    expect(result.message).toMatch(
      /loads 1 file\(s\) that aren't there: \/assets\/a\.js/,
    );
    expect(result.fix).toMatch(/npm run build/);
    fs.rmSync(dir, { recursive: true });
  });

  it("a STATIC_DIR without index.html is a settings error, as at start", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ts-check-"));
    const report = await checkConfig({ ...production, STATIC_DIR: dir });
    expect(byCheck(report, "settings")[0]).toMatchObject({
      status: "error",
      message: expect.stringMatching(/has no index\.html/),
    });
    expect(byCheck(report, "static app")[0].status).toBe("skip");
    fs.rmSync(dir, { recursive: true });
  });

  it("is skipped without STATIC_DIR", async () => {
    const report = await checkConfig(production);
    expect(byCheck(report, "static app")[0].status).toBe("skip");
  });
});

describe("checkConfig: avatars", () => {
  it("checks AVATAR_DIR is writable, and leaves nothing behind", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ts-avatars-"));
    const report = await checkConfig({ ...production, AVATAR_DIR: dir });
    expect(byCheck(report, "avatars")[0]).toMatchObject({ status: "ok" });
    expect(fs.readdirSync(dir)).toEqual([]);
    fs.rmSync(dir, { recursive: true });
  });

  it("fails an AVATAR_DIR it can't write", async () => {
    const file = path.join(os.tmpdir(), `ts-not-a-dir-${process.pid}`);
    fs.writeFileSync(file, "");
    const report = await checkConfig({ ...production, AVATAR_DIR: file });
    expect(byCheck(report, "avatars")[0]).toMatchObject({
      status: "error",
      message: expect.stringMatching(/cannot write to AVATAR_DIR/),
      fix: expect.stringMatching(/writable/),
    });
    expect(report.errors).toBe(1);
    fs.rmSync(file);
  });
});

describe("checkConfig: avatars in S3 (#391)", () => {
  const bucketEnv = {
    ...production,
    AVATAR_BUCKET: "avatars",
    AVATAR_S3_ENDPOINT: "http://minio:9000",
    AWS_ACCESS_KEY_ID: "key",
    AWS_SECRET_ACCESS_KEY: "s3-secret-value",
  };
  const client = (answer) => {
    const sent = [];
    return {
      sent,
      async send(command) {
        sent.push(command.input);
        throw answer;
      },
    };
  };
  const s3Error = (name, status) =>
    Object.assign(new Error(name), {
      name,
      $metadata: { httpStatusCode: status },
    });

  it.each([
    ["NoSuchKey", 404],
    ["AccessDenied", 403],
  ])("passes when a read of a missing key answers %s", async (name, status) => {
    const s3Client = client(s3Error(name, status));
    const report = await checkConfig(bucketEnv, { s3Client });
    expect(byCheck(report, "avatars")[0]).toMatchObject({
      status: "ok",
      message:
        "avatars at http://minio:9000 answers and accepts the credentials",
    });
    expect(s3Client.sent[0].Bucket).toBe("avatars");
    expect(s3Client.sent[0].Key).toMatch(/^avatars\/\.check-config-/);
  });

  it.each([
    ["InvalidAccessKeyId", 403, /AWS_ACCESS_KEY_ID/],
    ["SignatureDoesNotMatch", 403, /AWS_SECRET_ACCESS_KEY/],
    ["NoSuchBucket", 404, /create the bucket/],
  ])("fails with %s, and says what to fix", async (name, status, fix) => {
    const report = await checkConfig(bucketEnv, {
      s3Client: client(s3Error(name, status)),
    });
    const [avatars] = byCheck(report, "avatars");
    expect(avatars).toMatchObject({
      status: "error",
      fix: expect.stringMatching(fix),
    });
    expect(formatReport(report)).not.toContain("s3-secret-value");
    expect(report.errors).toBe(1);
  });

  it("fails an endpoint it can't reach", async () => {
    const error = Object.assign(new Error("fetch failed"), {
      cause: Object.assign(new Error("connect ECONNREFUSED"), {
        code: "ECONNREFUSED",
      }),
    });
    const report = await checkConfig(bucketEnv, { s3Client: client(error) });
    expect(byCheck(report, "avatars")[0]).toMatchObject({
      status: "error",
      fix: expect.stringMatching(/nothing listens there/),
    });
  });
});

describe("checkConfig: voice", () => {
  it("passes when LiveKit accepts the key", async () => {
    const seen = [];
    const report = await checkConfig(
      { ...production, ...voiceEnv },
      {
        roomService: (voice) => {
          seen.push(voice);
          return { listRooms: async () => [{}, {}] };
        },
      },
    );
    expect(seen).toEqual([
      { url: voiceEnv.LIVEKIT_URL, apiKey: "key", apiSecret: "secret-value" },
    ]);
    expect(byCheck(report, "voice")[0]).toMatchObject({
      status: "ok",
      message:
        "LiveKit at https://lk.example.com accepted the API key (2 room(s) open)",
    });
  });

  it("names a refused key, with the fix", async () => {
    const report = await checkConfig(
      { ...production, ...voiceEnv },
      {
        roomService: () => ({
          listRooms: async () => {
            throw Object.assign(new Error("invalid token"), { status: 401 });
          },
        }),
      },
    );
    expect(byCheck(report, "voice")[0]).toMatchObject({
      status: "error",
      fix: expect.stringMatching(/refused the API key or secret/),
    });
  });

  it("calls a real LiveKit API (Twirp) and reports a 401 from it", async () => {
    const requests = [];
    const server = http.createServer((req, res) => {
      requests.push({ url: req.url, auth: req.headers.authorization });
      res.statusCode = 401;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({ code: "unauthenticated", msg: "invalid token" }),
      );
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    try {
      const report = await checkConfig({
        ...production,
        ...voiceEnv,
        LIVEKIT_URL: `ws://127.0.0.1:${server.address().port}`,
      });
      expect(requests).toEqual([
        {
          url: "/twirp/livekit.RoomService/ListRooms",
          auth: expect.stringMatching(/^Bearer /),
        },
      ]);
      const [result] = byCheck(report, "voice");
      expect(result.status).toBe("error");
      expect(result.fix).toMatch(/refused the API key or secret/);
      // the secret is never in the report
      expect(formatReport(report)).not.toContain("secret-value");
    } finally {
      server.close();
    }
  });

  it("reports a LiveKit that can't be reached, and why", async () => {
    const port = await closedPort();
    const report = await checkConfig({
      ...production,
      ...voiceEnv,
      LIVEKIT_URL: `ws://127.0.0.1:${port}`,
    });
    expect(byCheck(report, "voice")[0]).toMatchObject({
      status: "error",
      message: expect.stringMatching(/ECONNREFUSED/),
      fix: expect.stringMatching(/nothing listens there/),
    });
  });

  it("gives up on a LiveKit that never answers", async () => {
    const report = await checkConfig(
      { ...production, ...voiceEnv },
      {
        timeout: 50,
        roomService: () => ({ listRooms: () => new Promise(() => {}) }),
      },
    );
    expect(byCheck(report, "voice")[0]).toMatchObject({
      status: "error",
      message: expect.stringMatching(/timed out/),
      fix: expect.stringMatching(/no answer in time/),
    });
  });

  it("is skipped with voice off", async () => {
    const report = await checkConfig(production);
    expect(byCheck(report, "voice")[0].status).toBe("skip");
  });
});

describe("checkConfig: the database", () => {
  it("reports a database it can't reach, without the password", async () => {
    const port = await closedPort();
    const report = await checkConfig({
      ...production,
      DATABASE_URL: `postgres://ts:hunter2pass@127.0.0.1:${port}/townsquare`,
    });
    const [result] = byCheck(report, "database");
    expect(result).toMatchObject({
      status: "error",
      message: expect.stringMatching(
        new RegExp(
          `cannot connect to 127\\.0\\.0\\.1:${port}/townsquare: .*ECONNREFUSED`,
        ),
      ),
      fix: expect.stringMatching(/nothing listens there/),
    });
    expect(formatReport(report)).not.toContain("hunter2pass");
  });
});

describeDb("checkConfig: the database (Postgres)", () => {
  let migrated;
  let empty;
  beforeAll(async () => {
    migrated = await createTestDatabase();
    empty = await createTestDatabase({ migrated: false });
  });
  afterAll(async () => {
    await migrated?.drop();
    await empty?.drop();
  });

  it("passes a migrated database", async () => {
    const report = await checkConfig({
      ...production,
      DATABASE_URL: migrated.url,
    });
    expect(byCheck(report, "database")[0]).toMatchObject({
      status: "ok",
      message: expect.stringMatching(
        /PostgreSQL \d+.*: \d+ migration\(s\) applied, 0 pending$/,
      ),
    });
  });

  it("passes a new database, saying its migrations are applied on start, and changes nothing", async () => {
    const report = await checkConfig({
      ...production,
      DATABASE_URL: empty.url,
    });
    expect(byCheck(report, "database")[0]).toMatchObject({
      status: "ok",
      message: expect.stringMatching(
        /0 migration\(s\) applied, \d+ pending \(applied when the server starts\)/,
      ),
    });
    const { rows } = await empty.pool.query(
      "SELECT to_regclass('schema_migrations') AS t",
    );
    expect(rows[0].t).toBeNull();
  });

  it("fails a database whose applied migration was edited", async () => {
    await migrated.pool.query(
      "UPDATE schema_migrations SET checksum = 'edited' WHERE version = 1",
    );
    const report = await checkConfig({
      ...production,
      DATABASE_URL: migrated.url,
    });
    expect(byCheck(report, "database")[0]).toMatchObject({
      status: "error",
      message: expect.stringMatching(/was edited after it was applied/),
      fix: expect.stringMatching(/different version of the server/),
    });
  });

  it("names a wrong password", async () => {
    const url = new URL(empty.url);
    url.password = "certainly-wrong";
    const report = await checkConfig({
      ...production,
      DATABASE_URL: url.toString(),
    });
    expect(byCheck(report, "database")[0]).toMatchObject({
      status: "error",
      fix: expect.stringMatching(/password in DATABASE_URL is wrong/),
    });
  });
});

/** Run server/index.js --check-config; resolves to { code, stdout }. */
function run(env) {
  return new Promise((resolve, reject) => {
    const child = spawn(
      process.execPath,
      ["server/index.js", "--check-config"],
      {
        cwd: ROOT,
        env: { PATH: process.env.PATH, ...env },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    let stdout = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout }));
  });
}

describe("node index.js --check-config", () => {
  it("exits 1 with every problem and its fix, without starting", async () => {
    const { code, stdout } = await run({
      NODE_ENV: "production",
      PORT: "nope",
    });
    expect(code).toBe(1);
    expect(stdout).toMatch(/^Checking the configuration/);
    expect(stdout).toMatch(/ERROR {2}settings +ALLOWED_ORIGINS must be set/);
    expect(stdout).toMatch(/ERROR {2}settings +No TLS mode configured/);
    expect(stdout).toMatch(/ERROR {2}settings +PORT must be/);
    expect(stdout).toMatch(/3 error\(s\), 0 warning\(s\)/);
    expect(stdout).not.toMatch(/"msg":"listening"/);
  });

  it("exits 0 when the server would start", async () => {
    const { code, stdout } = await run({ ...production, TRUST_PROXY: "0" });
    expect(code).toBe(0);
    expect(stdout).toMatch(/OK +settings +NODE_ENV=production/);
    expect(stdout).toMatch(/WARN +settings +TLS=off with TRUST_PROXY=0/);
    expect(stdout).toMatch(/No errors, 2 warning\(s\)\.\n$/);
  });
});
