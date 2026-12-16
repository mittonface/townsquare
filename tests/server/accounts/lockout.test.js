// @vitest-environment node
// Nobody can keep someone else locked out (security review of #67, finding
// 2). The escalating lock is per email *and* client network, so an
// attacker's guesses only lock the attacker; the account's own limit across
// all networks bounds the total guesses, and the owner's known device (the
// device cookie a successful login leaves) passes it. Signed-in requests
// that check the password (password change, account deletion) never use the
// email's limits at all.
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { createTestDatabase, describeDb } from "../db/helpers.js";
import {
  PASSWORD,
  createClock,
  deviceOf,
  fastHasher,
  register,
  startAccountsServer,
  tokenOf,
} from "./helpers.js";

const OWNER_IP = "198.51.100.200";
const DEVICE = "__Host-ts_device";

describeDb("lockout", () => {
  let db;
  let server;
  const clock = createClock();

  beforeAll(async () => {
    db = await createTestDatabase();
    server = await startAccountsServer(db, { clock, hasher: fastHasher() });
  });
  afterAll(async () => {
    await server?.stop();
    await db?.drop();
  });
  beforeEach(async () => {
    await db.pool.query("DELETE FROM login_throttle");
  });

  const login = (email, password, ip, headers = {}) =>
    server.api("POST", "/api/login", {
      body: { email, password },
      ip,
      headers,
    });
  /** The attacker: one wrong guess from each of `n` addresses. */
  async function guessFrom(email, n, first = 1) {
    for (let i = first; i < first + n; i++) {
      const res = await login(
        email,
        `guess ${i}`,
        `203.0.${i >> 8}.${i & 255}`,
      );
      expect([401, 429]).toContain(res.status);
    }
  }

  it("5 wrong guesses from 5 addresses don't stop the owner logging in", async () => {
    const { email } = await register(server, { ip: OWNER_IP });
    await guessFrom(email, 5);
    expect((await login(email, PASSWORD, OWNER_IP)).status).toBe(200);
    // and many more, kept up past every lock, don't either
    for (let round = 0; round < 3; round++) {
      await guessFrom(email, 5, 1);
      clock.advance(16 * 60 * 1000);
    }
    expect((await login(email, PASSWORD, OWNER_IP)).status).toBe(200);
  });

  it("the attacker's own network is locked, with escalating locks", async () => {
    const { email } = await register(server, { ip: OWNER_IP });
    const ip = "203.0.113.66";
    for (let i = 0; i < 5; i++) {
      expect((await login(email, `guess ${i}`, ip)).status).toBe(401);
    }
    const locked = await login(email, PASSWORD, ip);
    expect(locked.status).toBe(429);
    expect(locked.headers["retry-after"]).toBe("60");
  });

  it("guesses from very many networks hit the account's limit, but not its known device", async () => {
    const owner = await register(server, { ip: OWNER_IP });
    const first = await login(owner.email, PASSWORD, OWNER_IP);
    expect(first.status).toBe(200);
    const device = deviceOf(first);
    expect(device).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const cookie = first.cookies.find((c) => c.name === DEVICE);
    expect(cookie.attributes).toMatchObject({
      httponly: true,
      secure: true,
      samesite: "Strict",
      path: "/",
    });

    // the account's limit across all networks bounds the guesses
    await guessFrom(owner.email, 60);
    const statuses = [];
    for (let i = 100; i < 110; i++) {
      statuses.push(
        (await login(owner.email, "x guess", `192.0.2.${i}`)).status,
      );
    }
    expect(statuses.every((s) => s === 429)).toBe(true);
    // a new device of the owner's waits too (the documented trade-off)...
    expect((await login(owner.email, PASSWORD, OWNER_IP)).status).toBe(429);
    // ...but the device they logged in on before gets in
    const known = await login(owner.email, PASSWORD, OWNER_IP, {
      Cookie: `${DEVICE}=${device}`,
    });
    expect(known.status).toBe(200);
    // a device cookie of another account doesn't help
    const other = await register(server, { ip: "198.51.100.201" });
    expect(deviceOf(other.response)).toBeDefined();
    expect(
      (
        await login(owner.email, PASSWORD, OWNER_IP, {
          Cookie: `${DEVICE}=${deviceOf(other.response)}`,
        })
      ).status,
    ).toBe(429);
  });

  it("never blocks a signed-in password change or account deletion", async () => {
    const owner = await register(server, { ip: OWNER_IP });
    // lock the email every way an attacker can: many networks, the
    // account's limit, and the owner's own address
    await guessFrom(owner.email, 60);
    for (let i = 0; i < 6; i++) {
      await login(owner.email, `guess ${i}`, OWNER_IP);
    }
    expect((await login(owner.email, PASSWORD, OWNER_IP)).status).toBe(429);

    const changed = await server.api("POST", "/api/me/password", {
      cookie: owner.token,
      body: {
        currentPassword: PASSWORD,
        newPassword: "a fresh long passphrase",
      },
      ip: OWNER_IP,
    });
    expect(changed.status).toBe(204);
    const token = tokenOf(changed) ?? owner.token;
    const deleted = await server.api("DELETE", "/api/me", {
      cookie: token,
      body: { password: "a fresh long passphrase" },
      ip: OWNER_IP,
    });
    expect(deleted.status).toBe(204);
  });

  it("limits wrong passwords on signed-in requests per account and per address", async () => {
    const owner = await register(server, { ip: OWNER_IP });
    const change = (currentPassword, ip) =>
      server.api("POST", "/api/me/password", {
        cookie: owner.token,
        body: { currentPassword, newPassword: "a fresh long passphrase" },
        ip,
      });
    // per account: 10, from any address
    for (let i = 0; i < 10; i++) {
      expect((await change(`wrong ${i}`, `192.0.2.${i}`)).status).toBe(403);
    }
    const blocked = await change(PASSWORD, "192.0.2.50");
    expect(blocked.status).toBe(429);
    expect(blocked.headers["retry-after"]).toBe("360");
    // it never touched the email's login limits
    expect((await login(owner.email, PASSWORD, OWNER_IP)).status).toBe(200);
    clock.advance(6 * 60 * 1000);
    expect((await change(PASSWORD, "192.0.2.50")).status).toBe(204);
  });
});
