// @vitest-environment node
// The accounts HTTP API on a real Postgres (ADR 0002 phase 2): the happy
// paths, sessions and cookies, CSRF refusals and input validation.
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import http from "node:http";
import { createTestDatabase, describeDb } from "../db/helpers.js";
import { startServer } from "../helpers.js";
import {
  PASSWORD,
  createClock,
  fastHasher,
  register,
  request,
  sha256,
  startAccountsServer,
  tokenOf,
  uniqueEmail,
} from "./helpers.js";

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

describe("without a database", () => {
  let server;
  beforeAll(async () => {
    server = await startServer();
  });
  afterAll(() => server.stop());

  it.each([
    ["GET", "/api/me"],
    ["POST", "/api/login"],
    ["POST", "/api/register"],
    ["GET", "/api/anything"],
  ])("answers %s %s with 503 accounts unavailable", async (method, path) => {
    const res = await request(server.port, method, path, { body: {} });
    expect(res.status).toBe(503);
    expect(res.json).toEqual({
      error: "accounts_unavailable",
      message: "Accounts unavailable",
    });
  });

  it("still serves /healthz", async () => {
    const res = await request(server.port, "GET", "/healthz");
    expect(res.status).toBe(200);
  });
});

describeDb("accounts API", () => {
  let db;
  let server;
  let hasher;
  const clock = createClock();
  const api = (...args) => server.api(...args);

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

  const sessionsOf = async (accountId) =>
    (
      await db.pool.query(
        "SELECT * FROM auth_sessions WHERE account_id = $1 ORDER BY created_at",
        [accountId],
      )
    ).rows;

  describe("happy paths", () => {
    it("registers, logs in, reads me and logs out", async () => {
      const email = uniqueEmail();
      const reg = await api("POST", "/api/register", {
        body: { email, password: PASSWORD, displayName: "Ann" },
      });
      expect(reg.status).toBe(201);
      expect(reg.json).toEqual({
        id: expect.stringMatching(/^[0-9a-f-]{36}$/),
        email,
        displayName: "Ann",
        avatar: null,
        pronouns: "",
        // not until a link mailed to it is used (#331)
        verified: false,
      });
      const regToken = tokenOf(reg);
      expect(regToken).toMatch(/^[A-Za-z0-9_-]{43}$/);

      const me = await api("GET", "/api/me", { cookie: regToken });
      expect(me.status).toBe(200);
      expect(me.json).toEqual(reg.json);

      const login = await api("POST", "/api/login", {
        body: { email, password: PASSWORD },
      });
      expect(login.status).toBe(200);
      expect(login.json).toEqual(reg.json);
      const loginToken = tokenOf(login);
      expect(loginToken).not.toBe(regToken);
      expect(await sessionsOf(reg.json.id)).toHaveLength(2);

      const out = await api("POST", "/api/logout", { cookie: loginToken });
      expect(out.status).toBe(204);
      expect(out.cookies[0]).toMatchObject({
        name: "__Host-ts_session",
        value: "",
        attributes: { "max-age": "0" },
      });
      expect((await api("GET", "/api/me", { cookie: loginToken })).status).toBe(
        401,
      );
      // the other session is untouched
      expect((await api("GET", "/api/me", { cookie: regToken })).status).toBe(
        200,
      );
      expect(await sessionsOf(reg.json.id)).toHaveLength(1);
    });

    it("answers 401 to me when logged out, and to an unknown token", async () => {
      const none = await api("GET", "/api/me");
      expect(none.status).toBe(401);
      expect(none.json.error).toBe("not_logged_in");
      const forged = await api("GET", "/api/me", { cookie: "A".repeat(43) });
      expect(forged.status).toBe(401);
      // a stale cookie is cleared
      expect(forged.cookies[0].attributes["max-age"]).toBe("0");
      const junk = await api("GET", "/api/me", { cookie: "'; DROP TABLE x" });
      expect(junk.status).toBe(401);
    });

    it("logging out without a session is fine", async () => {
      expect((await api("POST", "/api/logout", { body: {} })).status).toBe(204);
    });

    it("logging in replaces the session the request came with", async () => {
      const { email, token, account } = await register(server);
      const login = await api("POST", "/api/login", {
        body: { email, password: PASSWORD },
        cookie: token,
      });
      expect(login.status).toBe(200);
      expect((await api("GET", "/api/me", { cookie: token })).status).toBe(401);
      expect(await sessionsOf(account.id)).toHaveLength(1);
    });

    it("changes the display name, which need not be unique", async () => {
      const a = await register(server, { displayName: "Sam" });
      const b = await register(server, { displayName: "Kim" });
      const res = await api("PATCH", "/api/me", {
        body: { displayName: "  Kim  " },
        cookie: a.token,
      });
      expect(res.status).toBe(200);
      expect(res.json).toEqual({ ...a.account, displayName: "Kim" });
      expect(
        (await api("GET", "/api/me", { cookie: b.token })).json.displayName,
      ).toBe("Kim");
      const bad = await api("PATCH", "/api/me", {
        body: { displayName: "x".repeat(41) },
        cookie: a.token,
      });
      expect(bad.status).toBe(400);
      const anonymous = await api("PATCH", "/api/me", {
        body: { displayName: "Lee" },
      });
      expect(anonymous.status).toBe(401);
    });

    it("sets, changes and clears pronouns, alone or with the display name (#307)", async () => {
      const { token, account } = await register(server, {
        displayName: "Pat",
      });
      expect(account.pronouns).toBe("");
      const patch = (body) => api("PATCH", "/api/me", { body, cookie: token });
      const stored = async () =>
        (
          await db.pool.query("SELECT pronouns FROM accounts WHERE id = $1", [
            account.id,
          ])
        ).rows[0].pronouns;

      let res = await patch({ pronouns: "  they/them " });
      expect(res.status).toBe(200);
      expect(res.json).toEqual({ ...account, pronouns: "they/them" });
      expect(await stored()).toBe("they/them");
      expect((await api("GET", "/api/me", { cookie: token })).json).toEqual(
        res.json,
      );
      // the name alone leaves the pronouns as they are
      res = await patch({ displayName: "Patrick" });
      expect(res.json).toEqual({
        ...account,
        displayName: "Patrick",
        pronouns: "they/them",
      });
      // both at once
      res = await patch({ displayName: "Pat", pronouns: "he/him" });
      expect(res.json).toEqual({ ...account, pronouns: "he/him" });
      // emoji (with their joiners) are fine, as in names
      res = await patch({ pronouns: "any 🏳️‍🌈" });
      expect(res.json.pronouns).toBe("any 🏳️‍🌈");
      // 40 characters, counted as code points
      res = await patch({ pronouns: "😀".repeat(40) });
      expect(res.status).toBe(200);
      // "" (or only spaces) clears them: stored as null
      res = await patch({ pronouns: "   " });
      expect(res.json).toEqual(account);
      expect(await stored()).toBeNull();
    });

    it("changes the password, rotates this session and revokes every other one", async () => {
      const { email, token, account } = await register(server);
      const other = tokenOf(
        await api("POST", "/api/login", {
          body: { email, password: PASSWORD },
        }),
      );
      const newPassword = "a much better passphrase";
      const res = await api("POST", "/api/me/password", {
        body: { currentPassword: PASSWORD, newPassword },
        cookie: token,
      });
      expect(res.status).toBe(204);
      // this device has a new token; the old one is gone like the others
      const rotated = tokenOf(res);
      expect(rotated).not.toBe(token);
      expect((await api("GET", "/api/me", { cookie: rotated })).status).toBe(
        200,
      );
      expect((await api("GET", "/api/me", { cookie: token })).status).toBe(401);
      expect((await api("GET", "/api/me", { cookie: other })).status).toBe(401);
      expect(await sessionsOf(account.id)).toHaveLength(1);

      const old = await api("POST", "/api/login", {
        body: { email, password: PASSWORD },
      });
      expect(old.status).toBe(401);
      const fresh = await api("POST", "/api/login", {
        body: { email, password: newPassword },
      });
      expect(fresh.status).toBe(200);
    });

    it("refuses a password change without the right current password", async () => {
      const { email, token } = await register(server);
      const wrong = await api("POST", "/api/me/password", {
        body: {
          currentPassword: "not my password",
          newPassword: "another good one",
        },
        cookie: token,
      });
      expect(wrong.status).toBe(403);
      const weak = await api("POST", "/api/me/password", {
        body: { currentPassword: PASSWORD, newPassword: "password1" },
        cookie: token,
      });
      expect(weak.status).toBe(400);
      expect(weak.json.error).toBe("invalid_password");
      const asEmail = await api("POST", "/api/me/password", {
        body: { currentPassword: PASSWORD, newPassword: email.toUpperCase() },
        cookie: token,
      });
      expect(asEmail.status).toBe(400);
      const anonymous = await api("POST", "/api/me/password", {
        body: { currentPassword: PASSWORD, newPassword: "another good one" },
      });
      expect(anonymous.status).toBe(401);
      // nothing changed
      const login = await api("POST", "/api/login", {
        body: { email, password: PASSWORD },
      });
      expect(login.status).toBe(200);
    });

    it("upgrades a hash made with outdated parameters on login", async () => {
      const { email, account } = await register(server);
      const old = fastHasher({ params: { memoryCost: 2048, timeCost: 1 } });
      await db.pool.query(
        "UPDATE accounts SET password_hash = $2 WHERE id = $1",
        [account.id, await old.hash(PASSWORD)],
      );
      expect(
        (
          await api("POST", "/api/login", {
            body: { email, password: PASSWORD },
          })
        ).status,
      ).toBe(200);
      const { rows } = await db.pool.query(
        "SELECT password_hash FROM accounts WHERE id = $1",
        [account.id],
      );
      expect(rows[0].password_hash).toMatch(
        /^\$argon2id\$v=19\$m=1024,t=1,p=1\$/,
      );
    });
  });

  describe("sessions", () => {
    it("stores only the SHA-256 of the token", async () => {
      const { token, account } = await register(server);
      const rows = await sessionsOf(account.id);
      expect(rows).toHaveLength(1);
      expect(rows[0].token_hash.equals(sha256(token))).toBe(true);
      expect(rows[0].token_hash.equals(Buffer.from(token, "base64url"))).toBe(
        false,
      );
      // the token appears nowhere in the table
      const { rows: dump } = await db.pool.query(
        "SELECT encode(token_hash, 'escape') || coalesce(user_agent, '') AS t FROM auth_sessions",
      );
      for (const { t } of dump) expect(t).not.toContain(token);
    });

    it("sets an httpOnly, Secure, SameSite=Strict, __Host- cookie for 30 days", async () => {
      const res = await api("POST", "/api/register", {
        body: { email: uniqueEmail(), password: PASSWORD, displayName: "C" },
      });
      // the session, and the known-device cookie (lockout.test.js)
      expect(res.cookies.map((c) => c.name)).toEqual([
        "__Host-ts_session",
        "__Host-ts_device",
      ]);
      const [cookie, device] = res.cookies;
      expect(cookie.attributes).toEqual({
        path: "/",
        "max-age": String(30 * 24 * 3600),
        httponly: true,
        secure: true,
        samesite: "Strict",
      });
      expect(cookie.attributes.domain).toBeUndefined();
      expect(device.attributes).toEqual({
        path: "/",
        "max-age": String(365 * 24 * 3600),
        httponly: true,
        secure: true,
        samesite: "Strict",
      });
      expect(res.headers["cache-control"]).toBe("no-store");
    });

    it("records a truncated user agent and the injected time", async () => {
      const res = await api("POST", "/api/register", {
        body: { email: uniqueEmail(), password: PASSWORD, displayName: "D" },
        headers: { "User-Agent": "U".repeat(1000) },
      });
      const [row] = await sessionsOf(res.json.id);
      expect(row.user_agent).toBe("U".repeat(256));
      expect(row.created_at.getTime()).toBe(clock.now());
      expect(row.expires_at.getTime()).toBe(clock.now() + 30 * DAY);
    });

    it("slides the expiry at most once an hour, and expires after 30 idle days", async () => {
      const { token, account } = await register(server);
      const start = clock.now();
      clock.advance(30 * 60 * 1000);
      const early = await api("GET", "/api/me", { cookie: token });
      expect(early.status).toBe(200);
      expect(early.cookies).toEqual([]);
      expect((await sessionsOf(account.id))[0].expires_at.getTime()).toBe(
        start + 30 * DAY,
      );

      clock.advance(HOUR);
      const later = await api("GET", "/api/me", { cookie: token });
      expect(later.status).toBe(200);
      expect(later.cookies[0]).toMatchObject({
        name: "__Host-ts_session",
        value: token,
      });
      const [row] = await sessionsOf(account.id);
      expect(row.last_seen_at.getTime()).toBe(clock.now());
      expect(row.expires_at.getTime()).toBe(clock.now() + 30 * DAY);

      clock.advance(30 * DAY - 1);
      expect((await api("GET", "/api/me", { cookie: token })).status).toBe(200);
      clock.advance(30 * DAY);
      expect((await api("GET", "/api/me", { cookie: token })).status).toBe(401);
    });

    it("ends a session 90 days after it started, however often it is used", async () => {
      const { token, account } = await register(server);
      const start = clock.now();
      // used every 20 days: the expiry slides, but never past 90 days
      for (let i = 0; i < 4; i++) {
        clock.advance(20 * DAY);
        const res = await api("GET", "/api/me", { cookie: token });
        expect(res.status).toBe(200);
        const [row] = await sessionsOf(account.id);
        const expected = Math.min(clock.now() + 30 * DAY, start + 90 * DAY);
        expect(row.expires_at.getTime()).toBe(expected);
        // the cookie's Max-Age matches
        expect(res.cookies[0].attributes["max-age"]).toBe(
          String(Math.floor((expected - clock.now()) / 1000)),
        );
      }
      clock.advance(10 * DAY - 1); // 90 days less 1 ms
      expect((await api("GET", "/api/me", { cookie: token })).status).toBe(200);
      clock.advance(1);
      expect((await api("GET", "/api/me", { cookie: token })).status).toBe(401);
    });

    it("ends a session 90 days after it started even if its expiry says otherwise", async () => {
      // e.g. a row whose expiry slid before the 90-day rule existed
      const { token, account } = await register(server);
      await db.pool.query(
        "UPDATE auth_sessions SET expires_at = created_at + interval '200 days' WHERE account_id = $1",
        [account.id],
      );
      clock.advance(90 * DAY);
      expect((await api("GET", "/api/me", { cookie: token })).status).toBe(401);
    });
  });

  describe("CSRF", () => {
    const login = { email: "x@example.com", password: PASSWORD };

    it.each([
      ["missing", null],
      ["foreign", "https://evil.example"],
      ["lookalike", "http://localhost.evil.example"],
      ["null", "null"],
      ["not http", "file://localhost"],
    ])(
      "refuses a %s Origin on every state-changing endpoint",
      async (_, origin) => {
        const { token } = await register(server);
        const cases = [
          ["POST", "/api/register", { ...login, displayName: "E" }],
          ["POST", "/api/login", login],
          ["POST", "/api/logout", {}],
          ["PATCH", "/api/me", { displayName: "Mallory" }],
          [
            "POST",
            "/api/me/password",
            { currentPassword: PASSWORD, newPassword: "pwned pwned pwned" },
          ],
          ["DELETE", "/api/me", { password: PASSWORD }],
        ];
        for (const [method, path, body] of cases) {
          const res = await api(method, path, {
            body,
            cookie: token,
            headers: { Origin: origin },
          });
          expect(res.status, `${method} ${path}`).toBe(403);
          expect(res.json.error).toBe("forbidden_origin");
        }
        // nothing happened: still logged in, same name, same password
        const me = await api("GET", "/api/me", { cookie: token });
        expect(me.status).toBe(200);
        expect(me.json.displayName).toBe("Alice");
      },
    );

    it("requires Content-Type: application/json, which forms can't send", async () => {
      for (const type of [
        "text/plain",
        "application/x-www-form-urlencoded",
        "multipart/form-data; boundary=x",
        null,
      ]) {
        const res = await api("POST", "/api/login", {
          body: login,
          headers: { "Content-Type": type },
        });
        expect(res.status, String(type)).toBe(415);
      }
      const ok = await api("POST", "/api/login", {
        body: login,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      });
      expect(ok.status).toBe(401);
    });

    it("never grants a CORS preflight", async () => {
      const res = await api("OPTIONS", "/api/login", {
        headers: { "Access-Control-Request-Method": "POST" },
      });
      expect(res.status).toBe(405);
      expect(res.headers["access-control-allow-origin"]).toBeUndefined();
    });
  });

  describe("validation", () => {
    it.each([
      ["an array", "[]"],
      ["null", "null"],
      ["a string", '"x"'],
      ["broken JSON", '{"email":'],
    ])("refuses %s as the body", async (_, raw) => {
      const res = await api("POST", "/api/login", { raw });
      expect(res.status).toBe(400);
    });

    it.each([
      [
        "an unknown field",
        { email: "a@b.co", password: PASSWORD, admin: true },
      ],
      [
        "__proto__",
        JSON.parse(
          `{"email":"a@b.co","password":"${PASSWORD}","__proto__":{"x":1}}`,
        ),
      ],
      ["a number password", { email: "a@b.co", password: 12345678 }],
      ["an array email", { email: ["a@b.co"], password: PASSWORD }],
      ["a missing password", { email: "a@b.co" }],
      ["an object password", { email: "a@b.co", password: { length: 8 } }],
    ])("refuses %s on login", async (_, body) => {
      const res = await api("POST", "/api/login", { body });
      expect(res.status).toBe(400);
      expect(res.json.error).toBe("invalid_request");
    });

    it.each([
      ["an unknown field", { extra: "x" }],
      ["a bad display name type", { displayName: 5 }],
    ])("refuses %s on register", async (_, extra) => {
      const res = await api("POST", "/api/register", {
        body: {
          email: uniqueEmail(),
          password: PASSWORD,
          displayName: "F",
          ...extra,
        },
      });
      expect(res.status).toBe(400);
    });

    it("refuses bodies over 4 KiB, declared or streamed", async () => {
      const big = JSON.stringify({
        email: "a@b.co",
        password: "x".repeat(5000),
      });
      const declared = await api("POST", "/api/login", { raw: big });
      expect(declared.status).toBe(413);

      // chunked, no Content-Length
      const streamed = await new Promise((resolve, reject) => {
        const req = http.request(
          {
            host: "127.0.0.1",
            port: server.port,
            method: "POST",
            path: "/api/login",
            headers: {
              Origin: "http://localhost:8080",
              "Content-Type": "application/json",
              "Transfer-Encoding": "chunked",
            },
          },
          (res) => {
            res.resume();
            resolve(res.statusCode);
          },
        );
        req.on("error", reject);
        for (let i = 0; i < 10; i++) req.write("x".repeat(1000));
        req.end();
      });
      expect(streamed).toBe(413);
    });

    it("bounds hashing cost: overlong passwords are refused before hashing", async () => {
      const verify = vi.spyOn(hasher, "verify");
      const hash = vi.spyOn(hasher, "hash");
      const login = await api("POST", "/api/login", {
        body: { email: "a@b.co", password: "x".repeat(129) },
      });
      expect(login.status).toBe(400);
      const reg = await api("POST", "/api/register", {
        body: {
          email: uniqueEmail(),
          password: "y".repeat(129),
          displayName: "G",
        },
      });
      expect(reg.status).toBe(400);
      expect(reg.json.error).toBe("invalid_password");
      expect(verify).not.toHaveBeenCalled();
      expect(hash).not.toHaveBeenCalled();
    });

    it("accepts 128 characters", async () => {
      const password = "é".repeat(128);
      const { email } = await register(server, { password });
      const res = await api("POST", "/api/login", {
        body: { email, password },
      });
      expect(res.status).toBe(200);
    });

    it("normalises emails: case, spaces and Unicode form", async () => {
      const { account } = await register(server, {
        email: "  Renée.Smith@Example.COM ",
      });
      expect(account.email).toBe("Renée.Smith@Example.COM");
      const res = await api("POST", "/api/login", {
        body: { email: "renée.smith@example.com", password: PASSWORD },
      });
      expect(res.status).toBe(200);
      const dup = await api("POST", "/api/register", {
        body: {
          email: "RENÉE.SMITH@EXAMPLE.COM",
          password: PASSWORD,
          displayName: "H",
        },
      });
      // ADR 0002: registration reveals a taken email (no email to notify);
      // the per-IP limit bounds probing
      expect(dup.status).toBe(409);
      expect(dup.json.error).toBe("email_taken");
      expect(dup.cookies).toEqual([]);
      const { rows } = await db.pool.query(
        "SELECT email_normalized FROM accounts WHERE email_normalized LIKE 'ren%'",
      );
      expect(rows).toEqual([{ email_normalized: "renée.smith@example.com" }]);
    });

    it("NFC-normalises passwords, so either form logs in", async () => {
      const password = "crème brulée";
      const { email } = await register(server, { password });
      const res = await api("POST", "/api/login", {
        body: { email, password: password.normalize("NFC") },
      });
      expect(res.status).toBe(200);
    });

    it.each([
      ["short", "short", /at least 8/],
      ["common", "iloveyou1", /too common/],
    ])("refuses a %s password on register", async (_, password, message) => {
      const res = await api("POST", "/api/register", {
        body: { email: uniqueEmail(), password, displayName: "I" },
      });
      expect(res.status).toBe(400);
      expect(res.json.message).toMatch(message);
    });

    it("refuses the email as the password", async () => {
      const email = uniqueEmail();
      const res = await api("POST", "/api/register", {
        body: { email, password: email, displayName: "J" },
      });
      expect(res.status).toBe(400);
    });

    it.each([
      ["empty", ""],
      ["blank", "   "],
      ["41 characters", "x".repeat(41)],
      ["a newline", "a\nb"],
      ["invisible (the Hangul filler)", "ㅤ"],
      ["a zero-width space", "Ann​"],
    ])("refuses a display name that is %s", async (_, displayName) => {
      const res = await api("POST", "/api/register", {
        body: { email: uniqueEmail(), password: PASSWORD, displayName },
      });
      expect(res.status).toBe(400);
      expect(res.json.error).toBe("invalid_display_name");
    });

    it.each([
      ["41 characters", "x".repeat(41)],
      ["a newline", "she\nher"],
      ["invisible (the braille blank)", "⠀"],
      ["a bidi override", "\u202Ehe/him"],
      ["a zero-width space", "she\u200B/her"],
      ["a zero-width joiner outside an emoji", "s\u200Dhe"],
      ["not a string", 7],
      ["null", null],
    ])("refuses pronouns that are %s (#307)", async (_, pronouns) => {
      const { token } = await register(server);
      const res = await api("PATCH", "/api/me", {
        body: { pronouns },
        cookie: token,
      });
      expect(res.status).toBe(400);
      if (typeof pronouns === "string") {
        expect(res.json.error).toBe("invalid_pronouns");
        expect(res.json.message).toMatch(/at most 40/);
      }
      expect(
        (await api("GET", "/api/me", { cookie: token })).json.pronouns,
      ).toBe("");
    });

    it("refuses an empty profile change, unknown fields and a bad name with good pronouns (#307)", async () => {
      const { token, account } = await register(server);
      for (const body of [
        {},
        { pronouns: "she/her", email: "x@y.z" },
        { displayName: "", pronouns: "she/her" },
        [],
      ]) {
        const res = await api("PATCH", "/api/me", { body, cookie: token });
        expect(res.status, JSON.stringify(body)).toBe(400);
      }
      expect((await api("GET", "/api/me", { cookie: token })).json).toEqual(
        account,
      );
    });

    it("refuses an invisible or bidi display name on a rename too", async () => {
      const { token } = await register(server);
      for (const displayName of ["⠀", "‮Ann", "A‍nn"]) {
        const res = await api("PATCH", "/api/me", {
          body: { displayName },
          cookie: token,
        });
        expect(res.status).toBe(400);
        expect(res.json.error).toBe("invalid_display_name");
      }
    });

    it("answers 404 for unknown endpoints and 405 for wrong methods", async () => {
      expect((await api("GET", "/api/nope")).status).toBe(404);
      expect((await api("GET", "/api")).status).toBe(404);
      const wrong = await api("GET", "/api/login");
      expect(wrong.status).toBe(405);
      expect(wrong.headers.allow).toBe("POST");
      expect((await api("PUT", "/api/me", { body: {} })).status).toBe(405);
      expect((await api("GET", "/api/constructor")).status).toBe(404);
      expect((await api("GET", "/api/__proto__")).status).toBe(404);
    });
  });
});

describeDb("development cookies", () => {
  let db;
  let server;
  beforeAll(async () => {
    db = await createTestDatabase();
    server = await startAccountsServer(db, { insecureCookies: true });
  });
  afterAll(async () => {
    await server?.stop();
    await db?.drop();
  });

  it("drops Secure only for plain-HTTP requests to localhost", async () => {
    const local = await server.api("POST", "/api/register", {
      body: { email: uniqueEmail(), password: PASSWORD, displayName: "K" },
      headers: { Host: `localhost:${server.port}` },
    });
    expect(local.status).toBe(201);
    expect(local.cookies[0].name).toBe("ts_session");
    expect(local.cookies[0].attributes.secure).toBeUndefined();
    expect(local.cookies[0].attributes.httponly).toBe(true);
    expect(local.cookies[0].attributes.samesite).toBe("Strict");
    const me = await server.api("GET", "/api/me", {
      cookie: local.cookies[0].value,
      cookieName: "ts_session",
      headers: { Host: `localhost:${server.port}` },
    });
    expect(me.status).toBe(200);

    const remote = await server.api("POST", "/api/register", {
      body: { email: uniqueEmail(), password: PASSWORD, displayName: "L" },
      headers: { Host: "townsquare.example" },
    });
    expect(remote.cookies[0].name).toBe("__Host-ts_session");
    expect(remote.cookies[0].attributes.secure).toBe(true);
  });
});
