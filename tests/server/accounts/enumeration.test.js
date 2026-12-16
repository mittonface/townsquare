// @vitest-environment node
// No account oracle (ADR 0002 section 2): login can't tell an unknown email
// from a wrong password, by status, body, headers, the password check it
// runs or how it is throttled.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createTestDatabase, describeDb } from "../db/helpers.js";
import {
  PASSWORD,
  fastHasher,
  randomIp,
  register,
  startAccountsServer,
  uniqueEmail,
} from "./helpers.js";

/** The parts of a response an attacker could compare. */
function observable(res) {
  const {
    date, // eslint-disable-line no-unused-vars
    ...headers
  } = res.headers;
  return { status: res.status, headers, text: res.text };
}

describeDb("login enumeration", () => {
  let db;
  let server;
  let hasher;
  let known;

  beforeAll(async () => {
    db = await createTestDatabase();
    hasher = fastHasher();
    server = await startAccountsServer(db, { hasher });
    known = await register(server);
  });
  afterAll(async () => {
    await server?.stop();
    await db?.drop();
  });
  beforeEach(async () => {
    await db.pool.query("DELETE FROM login_throttle");
  });

  const login = (email, password = "wrong password!", ip = randomIp()) =>
    server.api("POST", "/api/login", { body: { email, password }, ip });

  it("answers an unknown email exactly like a wrong password", async () => {
    const wrong = await login(known.email);
    const unknown = await login(uniqueEmail("nobody"));
    expect(wrong.status).toBe(401);
    expect(wrong.json).toEqual({
      error: "invalid_credentials",
      message: "Incorrect email or password",
    });
    expect(observable(unknown)).toEqual(observable(wrong));
    expect(unknown.cookies).toEqual([]);
  });

  it("verifies against a dummy hash for an unknown email", async () => {
    const verify = vi.spyOn(hasher, "verify");
    const dummy = await hasher.dummyHash();

    await login(uniqueEmail("nobody"), "some password");
    expect(verify).toHaveBeenCalledTimes(1);
    expect(verify).toHaveBeenCalledWith(dummy, "some password");
    // same parameters as a real hash, so it costs the same
    expect(dummy.split("$").slice(0, 4)).toEqual(
      (await hasher.hash("x")).split("$").slice(0, 4),
    );

    verify.mockClear();
    await login(known.email, "some password");
    expect(verify).toHaveBeenCalledTimes(1);
    const [digest] = verify.mock.calls[0];
    expect(digest).not.toBe(dummy);
    expect(digest).toMatch(/^\$argon2id\$/);
  });

  it("locks unknown and known emails alike, with the same 429", async () => {
    const unknownEmail = uniqueEmail("nobody");
    const results = { known: [], unknown: [] };
    const ip = randomIp();
    for (let i = 0; i < 6; i++) {
      results.known.push(observable(await login(known.email, undefined, ip)));
      results.unknown.push(
        observable(await login(unknownEmail, undefined, ip)),
      );
    }
    expect(results.unknown).toEqual(results.known);
    expect(results.known.map((r) => r.status)).toEqual([
      401, 401, 401, 401, 401, 429,
    ]);
    expect(JSON.parse(results.known[5].text)).toEqual({
      error: "too_many_attempts",
      message: "Too many attempts. Try again later.",
    });
    // the throttle rows exist for the unknown email too
    const { rows } = await db.pool.query(
      "SELECT key FROM login_throttle WHERE key LIKE 'email:%' ORDER BY key",
    );
    expect(rows.map((r) => r.key).sort()).toEqual(
      [
        `email:${known.email}`,
        `email:${known.email} net:${ip}`,
        `email:${unknownEmail}`,
        `email:${unknownEmail} net:${ip}`,
      ].sort(),
    );
  });

  it("gives the right password a session, and nothing else does", async () => {
    const ok = await login(known.email, PASSWORD);
    expect(ok.status).toBe(200);
    expect(ok.cookies.map((c) => c.name)).toEqual([
      "__Host-ts_session",
      "__Host-ts_device",
    ]);
  });
});
