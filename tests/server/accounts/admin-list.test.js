// @vitest-environment node
// admin.js list-accounts and whoami (#326): account ids for SANDBOX_ACCOUNTS
// without signing in, run as the real command against a real Postgres.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createTestDatabase, describeDb } from "../db/helpers.js";
import { register, startAccountsServer, uniqueEmail } from "./helpers.js";

const ADMIN = fileURLToPath(
  new URL("../../../server/admin.js", import.meta.url),
);

/** Run admin.js; resolves to { code, stdout, stderr }. */
function admin(args, env = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [ADMIN, ...args], {
      env: { PATH: process.env.PATH, ...env },
      stdio: ["ignore", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => (stdout += d));
    child.stderr.on("data", (d) => (stderr += d));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code, stdout, stderr }));
  });
}

describe("admin.js list-accounts and whoami without a database", () => {
  it("need DATABASE_URL", async () => {
    for (const args of [["list-accounts"], ["whoami", "a@example.com"]]) {
      const result = await admin(args);
      expect(result.code).toBe(2);
      expect(result.stderr).toBe("DATABASE_URL is not set\n");
    }
  });

  it("whoami needs one valid email", async () => {
    for (const args of [["whoami"], ["whoami", "a@b.co", "c@d.co"]]) {
      expect((await admin(args)).stderr).toMatch(/^Usage:/);
    }
    const result = await admin(["whoami", "not an email"], {
      DATABASE_URL: "postgres://unused",
    });
    expect(result.code).toBe(2);
    expect(result.stderr).toMatch(/not a valid email/);
  });

  it("the usage lists them", async () => {
    const { stderr } = await admin(["help"]);
    expect(stderr).toMatch(/list-accounts/);
    expect(stderr).toMatch(/whoami <email>/);
  });
});

describeDb("admin.js list-accounts and whoami", () => {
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

  it("list-accounts says when there are none", async () => {
    const result = await admin(["list-accounts"], { DATABASE_URL: db.url });
    expect(result).toEqual({
      code: 0,
      stdout: "No accounts yet.\n",
      stderr: "",
    });
  });

  it("list-accounts prints every account's id, email and name, oldest first", async () => {
    const first = await register(server, { displayName: "First" });
    // a name with a terminal escape (the API refuses them; one written to
    // the database some other way) is printed without it
    const second = await register(server);
    await db.pool.query("UPDATE accounts SET display_name = $2 WHERE id = $1", [
      second.account.id,
      "Evil\u001b[2Jname",
    ]);
    const result = await admin(["list-accounts"], { DATABASE_URL: db.url });
    expect(result.stderr).toBe("");
    expect(result.code).toBe(0);
    const lines = result.stdout.trimEnd().split("\n");
    expect(lines[0]).toMatch(/^ID\s+EMAIL\s+CREATED\s+DISPLAY NAME$/);
    expect(lines[1]).toMatch(
      new RegExp(
        `^${first.account.id}\\s+${first.email}\\s+\\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d\\s+First$`,
      ),
    );
    expect(lines[2]).toContain(second.account.id);
    expect(lines[2]).toContain("Evil [2Jname");
    expect(result.stdout).not.toContain("\u001b");
    expect(lines[3]).toBe("2 account(s).");
    // never a password hash
    expect(result.stdout).not.toContain("argon2");
  });

  it("whoami prints the account's id alone, for any spelling of the email", async () => {
    const { email, account } = await register(server);
    const result = await admin(["whoami", `  ${email.toUpperCase()} `], {
      DATABASE_URL: db.url,
    });
    expect(result).toEqual({ code: 0, stdout: `${account.id}\n`, stderr: "" });
  });

  it("whoami fails for an unknown email", async () => {
    const email = uniqueEmail();
    const result = await admin(["whoami", email], { DATABASE_URL: db.url });
    expect(result.code).toBe(1);
    expect(result.stdout).toBe("");
    expect(result.stderr).toBe(`No account with the email ${email}\n`);
  });
});
