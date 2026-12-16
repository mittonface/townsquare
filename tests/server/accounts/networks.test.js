// @vitest-environment node
// Coarser limits for IPv6 and caps across all clients (security review of
// #67, finding 3). An attacker with a routed /48 has 65,536 /64s, so per-/64
// limits alone would leave registration probing (409) and credential
// stuffing unthrottled: every IPv6 limit also applies per /48, and
// registrations and "email taken" answers have caps across all clients.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDatabase, describeDb } from "../db/helpers.js";
import {
  PASSWORD,
  createClock,
  register,
  startAccountsServer,
  uniqueEmail,
} from "./helpers.js";

const MINUTE = 60 * 1000;
/** An address in /64 number `i` of the /48 `prefix` (e.g. "2001:db8:aa"). */
const in48 = (prefix, i, host = 1) =>
  `${prefix}:${i.toString(16)}::${host.toString(16)}`;

describeDb("per-network limits", () => {
  let db;
  let server;
  const clock = createClock();

  beforeAll(async () => {
    db = await createTestDatabase();
    server = await startAccountsServer(db, { clock });
  });
  afterAll(async () => {
    await server?.stop();
    await db?.drop();
  });
  beforeEach(async () => {
    await db.pool.query("DELETE FROM login_throttle");
  });

  const login = (email, password, ip) =>
    server.api("POST", "/api/login", { body: { email, password }, ip });
  const registerFrom = (ip, email = uniqueEmail()) =>
    server.api("POST", "/api/register", {
      body: { email, password: PASSWORD, displayName: "N" },
      ip,
    });

  it("limits logins per IPv6 /48, however many /64s it holds", async () => {
    // 60 logins, each from its own /64 of one /48
    for (let i = 0; i < 60; i++) {
      const res = await login(
        uniqueEmail(),
        "a wrong guess",
        in48("2001:db8:aa", i),
      );
      expect(res.status).toBe(401);
    }
    const blocked = await login(
      uniqueEmail(),
      "x guess",
      in48("2001:db8:aa", 999),
    );
    expect(blocked.status).toBe(429);
    expect(blocked.headers["retry-after"]).toBe("2");
    // another /48 is unaffected
    expect(
      (await login(uniqueEmail(), "x guess", in48("2001:db8:bb", 1))).status,
    ).toBe(401);
  });

  it("locks an email per /48, not per /64", async () => {
    const { email } = await register(server);
    for (let i = 0; i < 5; i++) {
      await login(email, "a wrong guess", in48("2001:db8:cc", i));
    }
    expect((await login(email, PASSWORD, in48("2001:db8:cc", 77))).status).toBe(
      429,
    );
    expect((await login(email, PASSWORD, in48("2001:db8:dd", 1))).status).toBe(
      200,
    );
  });

  it("limits registrations per IPv6 /48 to 20 an hour", async () => {
    for (let i = 0; i < 20; i++) {
      expect((await registerFrom(in48("2001:db8:ee", i))).status).toBe(201);
    }
    const blocked = await registerFrom(in48("2001:db8:ee", 500));
    expect(blocked.status).toBe(429);
    expect((await registerFrom(in48("2001:db8:ef", 1))).status).toBe(201);
  });

  it("lets one address register 10 accounts an hour (deploy smoke tests)", async () => {
    const ip = "198.51.100.77";
    for (let i = 0; i < 10; i++) {
      expect((await registerFrom(ip)).status).toBe(201);
    }
    const blocked = await registerFrom(ip);
    expect(blocked.status).toBe(429);
    expect(blocked.headers["retry-after"]).toBe("360");
  });

  it("never blocks a game group of 20 signing up at once from their own addresses", async () => {
    for (let i = 0; i < 20; i++) {
      expect((await registerFrom(`192.0.2.${i + 1}`)).status).toBe(201);
    }
  });
});

describeDb("caps across all clients", () => {
  let db;
  let server;
  const clock = createClock();

  beforeAll(async () => {
    db = await createTestDatabase();
    // small caps, so the test doesn't need hundreds of requests
    server = await startAccountsServer(db, {
      clock,
      limits: {
        registerGlobal: { burst: 3, interval: MINUTE },
        emailTaken: { burst: 2, interval: MINUTE },
      },
    });
  });
  afterAll(async () => {
    await server?.stop();
    await db?.drop();
  });
  beforeEach(async () => {
    await db.pool.query("DELETE FROM login_throttle");
  });

  let n = 0;
  const registerFrom = (email = uniqueEmail()) =>
    server.api("POST", "/api/register", {
      body: { email, password: PASSWORD, displayName: "N" },
      ip: `198.18.${(n >> 8) & 255}.${n++ & 255}`,
    });

  describe("registrations", () => {
    it("are capped across every address", async () => {
      for (let i = 0; i < 3; i++) {
        expect((await registerFrom()).status).toBe(201);
      }
      const blocked = await registerFrom();
      expect(blocked.status).toBe(429);
      expect(blocked.headers["retry-after"]).toBe("60");
      clock.advance(MINUTE);
      expect((await registerFrom()).status).toBe(201);
    });
  });

  describe("'email taken' answers", () => {
    it("are capped across every address: past the cap a taken email gets 429, not 409", async () => {
      const taken = await register(server);
      clock.advance(10 * MINUTE);
      expect((await registerFrom(taken.email)).status).toBe(409);
      expect((await registerFrom(taken.email)).status).toBe(409);
      const capped = await registerFrom(taken.email);
      expect(capped.status).toBe(429);
      expect(capped.json.error).toBe("too_many_attempts");
      // a free email still registers, and the cap drains
      clock.advance(2 * MINUTE);
      expect((await registerFrom()).status).toBe(201);
      expect((await registerFrom(taken.email)).status).toBe(409);
    });
  });
});
