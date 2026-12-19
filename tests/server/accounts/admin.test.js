// @vitest-environment node
// The operator password reset (ADR 0002 section 3, phase 7), run as the
// real command against a real Postgres.
import { afterAll, beforeAll, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createTestDatabase, describeDb } from "../db/helpers.js";
import {
  PASSWORD,
  randomIp,
  register,
  startAccountsServer,
  tokenOf,
} from "./helpers.js";

const ADMIN = fileURLToPath(
  new URL("../../../server/admin.js", import.meta.url),
);
const NEW_PASSWORD = "operator chosen passphrase";

/** Run admin.js; resolves to { code, stdout, stderr }. */
function admin(args, { stdin = "", env = {} } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [ADMIN, ...args], {
      env: { PATH: process.env.PATH, ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
    child.stdin.end(stdin);
  });
}

describeDb("admin.js reset-password", () => {
  let db;
  let server;
  beforeAll(async () => {
    db = await createTestDatabase();
    server = await startAccountsServer(db);
  });
  afterAll(async () => {
    await server?.stop();
    await db?.drop();
  });

  const login = (email, password) =>
    server.api("POST", "/api/login", {
      body: { email, password },
      ip: randomIp(),
    });

  it("sets the password, revokes every session and clears the lock", async () => {
    const { email, token, account } = await register(server);
    const second = tokenOf(await login(email, PASSWORD));
    // lock the email with failed guesses, from one network and from many
    const ip = randomIp();
    const guess = (from) =>
      server.api("POST", "/api/login", {
        body: { email, password: "a wrong guess" },
        ip: from,
      });
    for (let i = 0; i < 5; i++) await guess(ip);
    for (let i = 0; i < 30; i++) await guess(randomIp());
    expect((await login(email, PASSWORD)).status).toBe(429);

    const result = await admin(
      ["reset-password", `  ${email.toUpperCase()} `, "--password-stdin"],
      { stdin: `${NEW_PASSWORD}\n`, env: { DATABASE_URL: db.url } },
    );
    expect(result.stderr).toBe("");
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(
      `Password reset for ${email}; 2 session(s) revoked.\n`,
    );
    // the password never appears in the output
    expect(result.stdout).not.toContain(NEW_PASSWORD);

    for (const t of [token, second]) {
      expect((await server.api("GET", "/api/me", { cookie: t })).status).toBe(
        401,
      );
    }
    const { rows } = await db.pool.query(
      "SELECT count(*)::int AS n FROM auth_sessions WHERE account_id = $1",
      [account.id],
    );
    expect(rows[0].n).toBe(0);
    // the stored hash uses the production parameters
    const { rows: hash } = await db.pool.query(
      "SELECT password_hash FROM accounts WHERE id = $1",
      [account.id],
    );
    expect(hash[0].password_hash).toMatch(
      /^\$argon2id\$v=19\$m=65536,t=3,p=1\$/,
    );

    const { rows: throttle } = await db.pool.query(
      "SELECT key FROM login_throttle WHERE starts_with(key, $1)",
      [`email:${email}`],
    );
    expect(throttle).toEqual([]);
    const { rows: devices } = await db.pool.query(
      "SELECT count(*)::int AS n FROM known_devices WHERE account_id = $1",
      [account.id],
    );
    expect(devices[0].n).toBe(0);
    expect((await login(email, PASSWORD)).status).toBe(401);
    expect((await login(email, NEW_PASSWORD)).status).toBe(200);
  });

  it("closes the account's live /v2 sockets at once (NOTIFY), like a logout", async () => {
    // a hijacker's socket must not keep acting as the member after a reset
    const { email, token } = await register(server);
    const socket = await server.connect("reset1", {
      cookie: `__Host-ts_session=${token}`,
    });
    socket.send({ t: "ping" });
    expect(await socket.next((m) => m.t === "pong")).toMatchObject({
      t: "pong",
    });

    const result = await admin(["reset-password", email, "--password-stdin"], {
      stdin: NEW_PASSWORD,
      env: { DATABASE_URL: db.url },
    });
    expect(result.code).toBe(0);
    // closed by the running server, which heard the reset
    expect(await socket.closed).toEqual({
      code: 4002,
      reason: "Password reset",
    });
  });

  it("fails for an unknown email and changes nothing", async () => {
    const result = await admin(
      ["reset-password", "nobody@example.com", "--password-stdin"],
      { stdin: NEW_PASSWORD, env: { DATABASE_URL: db.url } },
    );
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/No account/);
  });

  it("applies the password rules", async () => {
    const { email } = await register(server);
    for (const bad of ["short", "baseball1", email]) {
      const result = await admin(
        ["reset-password", email, "--password-stdin"],
        {
          stdin: bad,
          env: { DATABASE_URL: db.url },
        },
      );
      expect(result.code, bad).toBe(2);
    }
    expect((await login(email, PASSWORD)).status).toBe(200);
  });

  it("explains its usage, needs DATABASE_URL and a terminal or --password-stdin", async () => {
    expect((await admin([])).code).toBe(2);
    expect((await admin(["no-such-command"])).stderr).toMatch(/Usage/);
    expect((await admin(["reset-password"])).code).toBe(2);
    const noDb = await admin(["reset-password", "a@b.co", "--password-stdin"], {
      stdin: NEW_PASSWORD,
    });
    expect(noDb.code).toBe(2);
    expect(noDb.stderr).toMatch(/DATABASE_URL/);
    const noTty = await admin(["reset-password", "a@b.co"], {
      env: { DATABASE_URL: db.url },
    });
    expect(noTty.code).toBe(2);
    expect(noTty.stderr).toMatch(/--password-stdin/);
  });
});
