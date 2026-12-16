// @vitest-environment node
// Login and registration throttling on Postgres with an injected clock
// (ADR 0002 section 2): per email and network 5 failures then 1 min
// doubling to 15 min, per email 30 logins then 30 an hour, per IP 10 logins
// a minute (burst 20), registrations 5 an hour per IP. lockout.test.js
// covers why an attacker can't use them to keep the owner out.
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { createTestDatabase, describeDb } from "../db/helpers.js";
import {
  PASSWORD,
  createClock,
  fastHasher,
  randomIp,
  register,
  startAccountsServer,
  uniqueEmail,
} from "./helpers.js";

const require = createRequire(import.meta.url);
const { createThrottle } = require("../../../server/accounts/throttle.js");
const { createAccountStore } = require("../../../server/accounts/store.js");

const MINUTE = 60 * 1000;

describeDb("throttling", () => {
  let db;
  let server;
  let hasher;
  const clock = createClock();

  beforeAll(async () => {
    db = await createTestDatabase();
    hasher = fastHasher();
    server = await startAccountsServer(db, { clock, hasher });
  });
  afterAll(async () => {
    await server?.stop();
    await db?.drop();
  });
  beforeEach(async () => {
    await db.pool.query("DELETE FROM login_throttle");
  });

  const login = (email, password, ip = randomIp()) =>
    server.api("POST", "/api/login", { body: { email, password }, ip });
  const wrong = (email, ip) => login(email, "not the password", ip);

  it("locks an email on a network after 5 failures, even for the right password, then unlocks", async () => {
    const { email } = await register(server);
    const ip = randomIp();
    for (let i = 0; i < 5; i++) {
      expect((await wrong(email, ip)).status).toBe(401);
    }

    const verify = vi.spyOn(hasher, "verify");
    const locked = await login(email, PASSWORD, ip);
    expect(locked.status).toBe(429);
    expect(locked.headers["retry-after"]).toBe("60");
    expect(locked.cookies).toEqual([]);
    // a locked attempt doesn't even check the password
    expect(verify).not.toHaveBeenCalled();

    clock.advance(MINUTE - 1000);
    expect((await login(email, PASSWORD, ip)).status).toBe(429);
    clock.advance(1000);
    const ok = await login(email, PASSWORD, ip);
    expect(ok.status).toBe(200);
    // success forgets that network's failures
    const { rows } = await db.pool.query(
      "SELECT * FROM login_throttle WHERE key = $1",
      [`email:${email} net:${ip}`],
    );
    expect(rows).toEqual([]);
    expect((await wrong(email, ip)).status).toBe(401);
  });

  it("doubles the lock up to 15 minutes, and never locks for good", async () => {
    const { email } = await register(server);
    const ip = randomIp();
    for (let i = 0; i < 4; i++) await wrong(email, ip);
    const retries = [];
    for (let i = 0; i < 7; i++) {
      expect((await wrong(email, ip)).status).toBe(401);
      const res = await wrong(email, ip);
      expect(res.status).toBe(429);
      retries.push(Number(res.headers["retry-after"]));
      clock.advance(retries[i] * 1000);
    }
    expect(retries).toEqual([60, 120, 240, 480, 900, 900, 900]);
    expect((await login(email, PASSWORD, ip)).status).toBe(200);
  });

  it("forgets old failures after a day", async () => {
    const { email } = await register(server);
    const ip = randomIp();
    for (let i = 0; i < 4; i++) await wrong(email, ip);
    clock.advance(25 * 60 * MINUTE);
    for (let i = 0; i < 4; i++) {
      expect((await wrong(email, ip)).status).toBe(401);
    }
    expect((await login(email, PASSWORD, ip)).status).toBe(200);
  });

  it("limits logins to an email from all networks to 30, then 30 an hour", async () => {
    const { email } = await register(server);
    for (let i = 0; i < 30; i++) {
      expect((await wrong(email)).status).toBe(401);
    }
    const blocked = await wrong(email);
    expect(blocked.status).toBe(429);
    expect(blocked.headers["retry-after"]).toBe("120");
    clock.advance(2 * MINUTE);
    expect((await login(email, PASSWORD)).status).toBe(200);
  });

  it("can't be raced: parallel guesses get at most 5 tries", async () => {
    const { email } = await register(server);
    const ip = randomIp();
    const results = await Promise.all(
      Array.from({ length: 20 }, () => wrong(email, ip)),
    );
    const statuses = results.map((r) => r.status);
    expect(statuses.filter((s) => s === 401)).toHaveLength(5);
    expect(statuses.filter((s) => s === 429)).toHaveLength(15);
  });

  it("limits logins per IP to a burst of 20, then 10 a minute", async () => {
    const ip = "198.51.100.7";
    for (let i = 0; i < 20; i++) {
      expect((await wrong(uniqueEmail(), ip)).status).toBe(401);
    }
    const blocked = await wrong(uniqueEmail(), ip);
    expect(blocked.status).toBe(429);
    expect(blocked.headers["retry-after"]).toBe("6");
    // even the right password, for an unlocked account
    const { email } = await register(server);
    expect((await login(email, PASSWORD, ip)).status).toBe(429);
    // another IP is unaffected
    expect((await login(email, PASSWORD, "198.51.100.8")).status).toBe(200);

    clock.advance(6000);
    expect((await wrong(uniqueEmail(), ip)).status).toBe(401);
    expect((await wrong(uniqueEmail(), ip)).status).toBe(429);
    clock.advance(MINUTE);
    for (let i = 0; i < 10; i++) {
      expect((await wrong(uniqueEmail(), ip)).status).toBe(401);
    }
    expect((await wrong(uniqueEmail(), ip)).status).toBe(429);
  });

  it("counts successful logins against the IP too", async () => {
    // otherwise an attacker could reset the limit by logging into their own
    // account between guesses
    const ip = "198.51.100.9";
    const { email } = await register(server);
    for (let i = 0; i < 20; i++) {
      expect((await login(email, PASSWORD, ip)).status).toBe(200);
    }
    expect((await login(email, PASSWORD, ip)).status).toBe(429);
  });

  it("treats an IPv6 /64 as one client", async () => {
    for (let i = 0; i < 20; i++) {
      await wrong(uniqueEmail(), `2001:db8:5:6::${(i + 1).toString(16)}`);
    }
    expect((await wrong(uniqueEmail(), "2001:db8:5:6:ffff::1")).status).toBe(
      429,
    );
    expect((await wrong(uniqueEmail(), "2001:db8:5:7::1")).status).toBe(401);
  });

  it("limits registrations to 10 an hour per IP", async () => {
    const ip = "203.0.113.50";
    const attempt = () =>
      server.api("POST", "/api/register", {
        body: { email: uniqueEmail(), password: PASSWORD, displayName: "R" },
        ip,
      });
    for (let i = 0; i < 10; i++) expect((await attempt()).status).toBe(201);
    const blocked = await attempt();
    expect(blocked.status).toBe(429);
    expect(blocked.headers["retry-after"]).toBe("360");
    clock.advance(6 * MINUTE);
    expect((await attempt()).status).toBe(201);
    expect((await attempt()).status).toBe(429);
  });

  it("throttles wrong current passwords on a password change, per account", async () => {
    const { token } = await register(server);
    const change = (currentPassword) =>
      server.api("POST", "/api/me/password", {
        body: { currentPassword, newPassword: "a brand new passphrase" },
        cookie: token,
        ip: randomIp(),
      });
    for (let i = 0; i < 10; i++) {
      expect((await change("guess number " + i)).status).toBe(403);
    }
    expect((await change(PASSWORD)).status).toBe(429);
  });

  it("sweeps stale rows and expired auth sessions, keeping active locks", async () => {
    const { email, token } = await register(server);
    // 9 failures, each after the previous lock: the last locks for 15 min
    for (let i = 0; i < 9; i++) {
      await wrong(email, "192.0.2.1");
      clock.advance(16 * MINUTE);
    }
    await wrong(email, "192.0.2.1");
    await db.pool.query(
      "UPDATE login_throttle SET updated_at = updated_at - interval '2 days'",
    );
    const throttle = createThrottle({ pool: db.pool, now: clock.now });
    // the IP, email and global rows go; the locked email on that network stays
    expect(await throttle.sweep()).toBe(4);
    const { rows } = await db.pool.query("SELECT key FROM login_throttle");
    expect(rows).toEqual([{ key: `email:${email} net:192.0.2.1` }]);
    clock.advance(16 * MINUTE);
    expect(await throttle.sweep()).toBe(1);

    const store = createAccountStore(db.pool, clock.now);
    expect(await store.deleteExpiredSessions()).toBe(0);
    clock.advance(31 * 24 * 60 * MINUTE);
    expect(await store.deleteExpiredSessions()).toBeGreaterThanOrEqual(1);
    expect((await server.api("GET", "/api/me", { cookie: token })).status).toBe(
      401,
    );
  });
});
