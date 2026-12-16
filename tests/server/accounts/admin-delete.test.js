// @vitest-environment node
// The operator's account deletion (`node server/admin.js delete-account`,
// ADR 0002 phase 6) on a real Postgres. It shares the deletion code with
// DELETE /api/me, and a running server hears of it (NOTIFY) and removes the
// member from its live games.
import { afterAll, beforeAll, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { PassThrough } from "node:stream";
import { fileURLToPath } from "node:url";
import { createTestDatabase, describeDb } from "../db/helpers.js";
import { seedGame } from "./history.js";
import {
  PASSWORD,
  randomIp,
  register,
  startAccountsServer,
} from "./helpers.js";

const require = createRequire(import.meta.url);
const { main } = require("../../../server/admin.js");

const ADMIN = fileURLToPath(
  new URL("../../../server/admin.js", import.meta.url),
);
const cookie = (token) => `__Host-ts_session=${token}`;

/** Run admin.js; resolves to { code, stdout, stderr }. */
function admin(args, { env = {} } = {}) {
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
    child.stdin.end();
  });
}

/** main() with a fake terminal that answers `line`. */
async function adminOnTty(args, line, env) {
  const stdin = Object.assign(new PassThrough(), { isTTY: true });
  const out = new PassThrough();
  const err = new PassThrough();
  let stdout = "";
  let stderr = "";
  out.on("data", (d) => (stdout += d));
  err.on("data", (d) => (stderr += d));
  const done = main(args, { env, stdin, stdout: out, stderr: err });
  stdin.end(`${line}\n`);
  return { code: await done, stdout, stderr };
}

describeDb("admin.js delete-account", () => {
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

  const exists = async (id) =>
    (await db.pool.query("SELECT 1 FROM accounts WHERE id = $1", [id]))
      .rowCount === 1;

  async function join(session, as, token) {
    const client = await server.connect(session, { cookie: cookie(token) });
    client.send({ t: "join", as });
    const welcome = await client.next((m) => m.t !== "pong");
    if (welcome.t !== "welcome") throw new Error(`join: ${welcome.code}`);
    client.view = (await client.next((m) => m.t === "view")).view;
    return client;
  }

  it("deletes like the API does, and a running server removes the member from its live games", async () => {
    const st = await join(
      "adm1",
      "storyteller",
      (await register(server)).token,
    );
    const alice = await register(server, { displayName: "Alice" });
    const bob = await register(server, { displayName: "Bob" });
    const aliceSocket = await join("adm1", "player", alice.token);
    const { participantIds } = await seedGame(db.pool, {
      participants: [
        { accountId: alice.account.id, name: "Alice", seatIndex: 0 },
        { accountId: bob.account.id, name: "Bob", seatIndex: 1 },
      ],
    });

    const result = await admin(
      ["delete-account", ` ${alice.email.toUpperCase()}`, "--yes"],
      { env: { DATABASE_URL: db.url } },
    );
    expect(result.stderr).toBe("");
    expect(result.code).toBe(0);
    expect(result.stdout).toBe(
      `Deleted ${alice.email}; 1 session(s) revoked, 1 game record(s) anonymised.\n`,
    );

    expect(await exists(alice.account.id)).toBe(false);
    const { rows } = await db.pool.query(
      "SELECT id, account_id, name FROM game_participants WHERE id = ANY($1)",
      [participantIds],
    );
    expect(rows).toEqual(
      expect.arrayContaining([
        { id: participantIds[0], account_id: null, name: "Deleted player" },
        { id: participantIds[1], account_id: bob.account.id, name: "Bob" },
      ]),
    );
    // the server heard: her socket closes and the storyteller sees her go
    expect(await aliceSocket.closed).toEqual({
      code: 4006,
      reason: "Account deleted",
    });
    for (;;) {
      const { view } = await st.next((m) => m.t === "view");
      if (!view.members.some((m) => m.id === alice.account.id)) break;
    }
    expect(
      (await server.api("GET", "/api/me", { cookie: alice.token })).status,
    ).toBe(401);
    // the email is free again
    expect(
      (await register(server, { email: alice.email })).account.id,
    ).not.toBe(alice.account.id);
  });

  it("asks for the email again on a terminal, and deletes nothing if it doesn't match", async () => {
    const alice = await register(server);
    const env = { DATABASE_URL: db.url };
    const wrong = await adminOnTty(
      ["delete-account", alice.email],
      "someone.else@example.com",
      env,
    );
    expect(wrong.code).toBe(2);
    expect(wrong.stderr).toMatch(/Type its email again/);
    expect(wrong.stderr).toMatch(/doesn't match; nothing was deleted/);
    expect(await exists(alice.account.id)).toBe(true);

    const right = await adminOnTty(
      ["delete-account", alice.email],
      alice.email.toUpperCase(),
      env,
    );
    expect(right.code).toBe(0);
    expect(await exists(alice.account.id)).toBe(false);
  });

  it("refuses to run unattended without --yes", async () => {
    const alice = await register(server);
    const result = await admin(["delete-account", alice.email], {
      env: { DATABASE_URL: db.url },
    });
    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(/--yes/);
    expect(await exists(alice.account.id)).toBe(true);
    // still signed in
    const login = await server.api("POST", "/api/login", {
      body: { email: alice.email, password: PASSWORD },
      ip: randomIp(),
    });
    expect(login.status).toBe(200);
  });

  it("fails for an unknown email, a bad address, or no DATABASE_URL", async () => {
    const env = { DATABASE_URL: db.url };
    const unknown = await admin(
      ["delete-account", "nobody@example.com", "--yes"],
      { env },
    );
    expect(unknown.code).toBe(1);
    expect(unknown.stderr).toMatch(/No account/);
    expect(
      (await admin(["delete-account", "not-an-email", "--yes"], { env })).code,
    ).toBe(2);
    expect((await admin(["delete-account"], { env })).code).toBe(2);
    const noDb = await admin(["delete-account", "a@b.co", "--yes"]);
    expect(noDb.code).toBe(2);
    expect(noDb.stderr).toMatch(/DATABASE_URL/);
  });
});
