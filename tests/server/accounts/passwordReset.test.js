// @vitest-environment node
// Password resets by email (#331, ADR 0002 section 3 addendum) on a real
// Postgres: off by default; no account oracle in the answer or its timing;
// tokens single-use, short-lived, hashed at rest and replaced by a newer
// request; every auth session revoked, sockets included; rate limits per
// client, IPv6 /48 and email; the CSRF checks of every other endpoint.
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { createTestDatabase, describeDb } from "../db/helpers.js";
import { startSmtpCatcher } from "./smtpCatcher.js";
import {
  ALLOWED_ORIGIN,
  PASSWORD,
  randomIp,
  register,
  startAccountsServer,
  tokenOf,
  uniqueEmail,
} from "./helpers.js";

const require = createRequire(import.meta.url);
const { mailConfig } = require("../../../server/accounts/mailer.js");

const NEW_PASSWORD = "a brand new passphrase";
const MINUTE = 60 * 1000;
const SITE_URL = "https://play.example.com";

const MAIL = mailConfig({
  SMTP_HOST: "smtp.invalid",
  EMAIL_FROM: "Town Square <noreply@example.com>",
  SITE_URL,
  SITE_NAME: "Test Square",
});

/**
 * A transport that keeps what it is asked to send. While `hold()` is in
 * force, sending waits until `release()`.
 */
function fakeTransport() {
  const sent = [];
  let gate = null;
  let open = () => {};
  return {
    sent,
    hold() {
      gate = new Promise((resolve) => (open = resolve));
    },
    release() {
      open();
      gate = null;
    },
    async sendMail(message) {
      if (gate) await gate;
      sent.push(message);
      return { messageId: `<${sent.length}@test>` };
    },
  };
}

/** The token in a sent reset email's link. */
function tokenIn(message) {
  const match = /#reset=([A-Za-z0-9_-]{43})\b/.exec(message.text);
  if (!match) throw new Error(`no reset link in ${message.text}`);
  return match[1];
}

/** The parts of a response an attacker could compare. */
function observable(res) {
  const {
    date, // eslint-disable-line no-unused-vars
    ...headers
  } = res.headers;
  return { status: res.status, headers, text: res.text };
}

describeDb("password reset emails: off by default", () => {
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

  it("has no email endpoints without an email transport", async () => {
    const { email } = await register(server);
    for (const [method, path, body] of [
      ["GET", "/api/email"],
      ["POST", "/api/password-reset", { email }],
      ["POST", "/api/me/verify-email", {}],
      ["POST", "/api/verify-email/confirm", { token: "a".repeat(43) }],
      [
        "POST",
        "/api/password-reset/confirm",
        { token: "a".repeat(43), password: NEW_PASSWORD },
      ],
    ]) {
      const res = await server.api(method, path, { body, ip: randomIp() });
      expect(res.status).toBe(404);
      expect(res.json).toEqual({
        error: "not_found",
        message: "No such endpoint",
      });
    }
    const { rows } = await db.pool.query(
      "SELECT count(*)::int AS n FROM email_tokens",
    );
    expect(rows[0].n).toBe(0);
  });
});

describeDb("password reset emails", () => {
  let db;
  let server;
  let transport;

  beforeAll(async () => {
    db = await createTestDatabase();
    transport = fakeTransport();
    server = await startAccountsServer(db, {
      server: { mail: MAIL, mailTransport: transport },
    });
  });
  afterAll(async () => {
    await server?.stop();
    await db?.drop();
  });
  beforeEach(async () => {
    await db.pool.query("DELETE FROM login_throttle");
    transport.sent.length = 0;
  });

  const ask = (email, ip = randomIp(), options = {}) =>
    server.api("POST", "/api/password-reset", {
      body: { email },
      ip,
      ...options,
    });
  const confirm = (token, password = NEW_PASSWORD, options = {}) =>
    server.api("POST", "/api/password-reset/confirm", {
      body: { token, password },
      ip: randomIp(),
      ...options,
    });
  const login = (email, password) =>
    server.api("POST", "/api/login", {
      body: { email, password },
      ip: randomIp(),
    });

  /**
   * Register an account and verify its address (reset links go only to
   * verified ones; verification.test.js tests verifying), then forget the
   * verification email registering sent.
   */
  async function registered() {
    const result = await register(server);
    await server.idle();
    await db.pool.query(
      "UPDATE accounts SET email_verified_at = now() WHERE id = $1",
      [result.account.id],
    );
    transport.sent.length = 0;
    return result;
  }

  /** Ask for a reset of `email` and resolve to the token mailed. */
  async function mailedToken(email) {
    const before = transport.sent.length;
    expect((await ask(email)).status).toBe(202);
    await server.idle();
    expect(transport.sent.length).toBe(before + 1);
    return tokenIn(transport.sent.at(-1));
  }

  it("says email is on, for the app's Forgot password? link", async () => {
    const res = await server.api("GET", "/api/email");
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ enabled: true });
  });

  it("mails the account a link with a token stored only as a hash", async () => {
    const { email, account } = await registered();
    const res = await ask(` ${email.toUpperCase()} `);
    expect(res.status).toBe(202);
    expect(res.json).toEqual({
      message:
        "If an account has that email, we've sent it a link to reset the password.",
    });
    await server.idle();
    expect(transport.sent).toHaveLength(1);
    const [message] = transport.sent;
    expect(message).toMatchObject({
      from: "Town Square <noreply@example.com>",
      to: email,
      subject: "Reset your Test Square password",
    });
    const token = tokenIn(message);
    expect(message.text).toContain(`${SITE_URL}/#reset=${token}`);
    expect(message.html).toContain(`href="${SITE_URL}/#reset=${token}"`);
    expect(message.text).toMatch(/for 30 minutes/);

    const { rows } = await db.pool.query(
      `SELECT token_hash, account_id, email_normalized, created_at, expires_at
       FROM email_tokens WHERE purpose = 'reset' AND account_id = $1`,
      [account.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].email_normalized).toBe(email);
    expect(rows[0].account_id).toBe(account.id);
    expect(rows[0].token_hash).toEqual(
      crypto.createHash("sha256").update(token).digest(),
    );
    expect(rows[0].expires_at - rows[0].created_at).toBe(30 * MINUTE);
  });

  it("answers an unknown email exactly as a known one, and mails nobody", async () => {
    const { email } = await registered();
    const known = await ask(email);
    const unknown = await ask(uniqueEmail("nobody"));
    expect(observable(unknown)).toEqual(observable(known));
    expect(unknown.cookies).toEqual([]);
    await server.idle();
    expect(transport.sent.map((m) => m.to)).toEqual([email]);
  });

  it("answers before looking the account up or sending, so timing can't tell", async () => {
    const { email } = await registered();
    transport.hold();
    try {
      // sending is stuck, yet the answer comes
      expect((await ask(email)).status).toBe(202);
      expect(transport.sent).toHaveLength(0);
    } finally {
      transport.release();
    }
    await server.idle();
    expect(transport.sent).toHaveLength(1);
  });

  it("sets the new password once, and signs the account out everywhere", async () => {
    const { email, token: cookie } = await registered();
    const second = tokenOf(await login(email, PASSWORD));
    const socket = await server.connect("reset2", {
      cookie: `__Host-ts_session=${cookie}`,
    });
    socket.send({ t: "ping" });
    await socket.next((m) => m.t === "pong");

    const token = await mailedToken(email);
    const res = await confirm(token);
    expect(res.status).toBe(204);
    // nobody is signed in by it
    expect(res.cookies).toEqual([]);

    expect(await socket.closed).toEqual({
      code: 4002,
      reason: "Password reset",
    });
    for (const session of [cookie, second]) {
      expect(
        (await server.api("GET", "/api/me", { cookie: session })).status,
      ).toBe(401);
    }
    expect((await login(email, PASSWORD)).status).toBe(401);
    expect((await login(email, NEW_PASSWORD)).status).toBe(200);

    // single use
    expect((await confirm(token, "yet another passphrase")).json).toEqual({
      error: "invalid_reset_token",
      message: "This reset link has expired or has already been used",
    });
    expect((await login(email, NEW_PASSWORD)).status).toBe(200);
  });

  it("forgets known devices and clears login locks, as the operator reset does", async () => {
    const { email, account } = await registered();
    for (let i = 0; i < 5; i++) await login(email, "wrong password!");
    const token = await mailedToken(email);
    expect((await confirm(token)).status).toBe(204);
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
  });

  it("clears the cookie of a browser that confirms while signed in", async () => {
    const { email, token: cookie } = await registered();
    const token = await mailedToken(email);
    const res = await confirm(token, NEW_PASSWORD, { cookie });
    expect(res.status).toBe(204);
    expect(res.cookies).toEqual([
      expect.objectContaining({ name: "__Host-ts_session", value: "" }),
    ]);
  });

  it("expires a token after 30 minutes", async () => {
    const { email } = await registered();
    const token = await mailedToken(email);
    server.clock.advance(30 * MINUTE);
    expect((await confirm(token)).json?.error).toBe("invalid_reset_token");
    expect((await login(email, PASSWORD)).status).toBe(200);
    // and the sweep deletes it
    await server.runJob("hourly sweep");
    const { rows } = await db.pool.query(
      "SELECT count(*)::int AS n FROM email_tokens WHERE token_hash = $1",
      [crypto.createHash("sha256").update(token).digest()],
    );
    expect(rows[0].n).toBe(0);
  });

  it("works up to its last minute", async () => {
    const { email } = await registered();
    const token = await mailedToken(email);
    server.clock.advance(30 * MINUTE - 1000);
    expect((await confirm(token)).status).toBe(204);
  });

  it("replaces an older token with a newer request", async () => {
    const { email } = await registered();
    const first = await mailedToken(email);
    const second = await mailedToken(email);
    expect(second).not.toBe(first);
    expect((await confirm(first)).json?.error).toBe("invalid_reset_token");
    expect((await confirm(second)).status).toBe(204);
  });

  it("cancels the link when the password is changed while signed in", async () => {
    const { email, token: cookie } = await registered();
    const token = await mailedToken(email);
    const changed = await server.api("POST", "/api/me/password", {
      body: { currentPassword: PASSWORD, newPassword: NEW_PASSWORD },
      cookie,
      ip: randomIp(),
    });
    expect(changed.status).toBe(204);
    expect((await confirm(token, "yet another passphrase")).json?.error).toBe(
      "invalid_reset_token",
    );
  });

  it("applies the password rules, and keeps the token for another try", async () => {
    const { email } = await registered();
    const token = await mailedToken(email);
    expect((await confirm(token, "short")).json).toEqual({
      error: "invalid_password",
      message: "Password must be at least 8 characters",
    });
    expect((await confirm(token, "password")).json?.message).toMatch(
      /too common/,
    );
    expect((await confirm(token, email.toUpperCase())).json?.message).toBe(
      "Password must not be your email address",
    );
    expect((await confirm(token)).status).toBe(204);
  });

  it("refuses malformed requests", async () => {
    expect((await confirm("not-a-token")).json?.error).toBe(
      "invalid_reset_token",
    );
    const missing = await server.api("POST", "/api/password-reset/confirm", {
      body: { token: "a".repeat(43) },
      ip: randomIp(),
    });
    expect(missing.status).toBe(400);
    expect((await ask("not an email")).json?.error).toBe("invalid_email");
    const extra = await server.api("POST", "/api/password-reset", {
      body: { email: uniqueEmail(), password: "x" },
      ip: randomIp(),
    });
    expect(extra.status).toBe(400);
  });

  it("refuses other sites' pages and non-JSON bodies (CSRF)", async () => {
    const { email } = await registered();
    const foreign = await ask(email, randomIp(), {
      headers: { Origin: "https://evil.example" },
    });
    expect(foreign.status).toBe(403);
    const form = await ask(email, randomIp(), {
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
    });
    expect(form.status).toBe(415);
    const noOrigin = await ask(email, randomIp(), {
      headers: { Origin: null },
    });
    expect(noOrigin.status).toBe(403);
    await server.idle();
    expect(transport.sent).toHaveLength(0);
    expect(ALLOWED_ORIGIN).toBeTruthy();
  });

  it("limits requests per email, known or not, with the same 429", async () => {
    const { email } = await registered();
    const nobody = uniqueEmail("nobody");
    for (let i = 0; i < 3; i++) {
      expect((await ask(email)).status).toBe(202);
      expect((await ask(nobody)).status).toBe(202);
    }
    const known = await ask(email);
    const unknown = await ask(nobody);
    expect(known.status).toBe(429);
    expect(known.json?.error).toBe("too_many_attempts");
    expect(observable(unknown)).toEqual(observable(known));
    await server.idle();
    expect(transport.sent).toHaveLength(3);
    // one more an hour after that
    server.clock.advance(20 * MINUTE);
    expect((await ask(email)).status).toBe(202);
  });

  it("limits requests per client, and per IPv6 /48", async () => {
    const ip = randomIp();
    for (let i = 0; i < 5; i++) {
      expect((await ask(uniqueEmail(), ip)).status).toBe(202);
    }
    expect((await ask(uniqueEmail(), ip)).status).toBe(429);
    expect((await ask(uniqueEmail())).status).toBe(202);

    // ten /64s of one /48: 10 between them
    const prefix = `2001:db8:${crypto.randomBytes(2).toString("hex")}`;
    const answers = [];
    for (let i = 0; i < 11; i++) {
      answers.push((await ask(uniqueEmail(), `${prefix}:${i}::1`)).status);
    }
    expect(answers.slice(0, 10)).toEqual(Array(10).fill(202));
    expect(answers[10]).toBe(429);
  });

  it("limits new passwords from reset links per client", async () => {
    const ip = randomIp();
    for (let i = 0; i < 10; i++) {
      expect((await confirm("a".repeat(43), NEW_PASSWORD, { ip })).status).toBe(
        400,
      );
    }
    expect((await confirm("a".repeat(43), NEW_PASSWORD, { ip })).status).toBe(
      429,
    );
  });

  it("deletes the account's token with the account", async () => {
    const { email, token: cookie, account } = await registered();
    await mailedToken(email);
    const res = await server.api("DELETE", "/api/me", {
      body: { password: PASSWORD },
      cookie,
      ip: randomIp(),
    });
    expect(res.status).toBe(204);
    const { rows } = await db.pool.query(
      "SELECT count(*)::int AS n FROM email_tokens WHERE account_id = $1",
      [account.id],
    );
    expect(rows[0].n).toBe(0);
  });
});

describeDb("password reset emails: a global ceiling", () => {
  let db;
  let server;
  let transport;
  beforeAll(async () => {
    db = await createTestDatabase();
    transport = fakeTransport();
    server = await startAccountsServer(db, {
      limits: { mailGlobal: { burst: 3 } },
      server: { mail: MAIL, mailTransport: transport },
    });
  });
  afterAll(async () => {
    await server?.stop();
    await db?.drop();
  });

  it("caps the mail sent for every client together", async () => {
    const statuses = [];
    for (let i = 0; i < 4; i++) {
      statuses.push(
        (
          await server.api("POST", "/api/password-reset", {
            body: { email: uniqueEmail() },
            ip: randomIp(),
          })
        ).status,
      );
    }
    expect(statuses).toEqual([202, 202, 202, 429]);
  });
});

describeDb("password reset emails over SMTP", () => {
  let db;
  let server;
  let catcher;
  beforeAll(async () => {
    db = await createTestDatabase();
    catcher = await startSmtpCatcher({
      auth: { user: "mailer", pass: "s3cret" },
    });
    server = await startAccountsServer(db, {
      server: {
        mail: mailConfig({
          SMTP_HOST: "127.0.0.1",
          SMTP_PORT: String(catcher.port),
          SMTP_TLS: "none",
          SMTP_USER: "mailer",
          SMTP_PASSWORD: "s3cret",
          EMAIL_FROM: "noreply@example.com",
          SITE_URL,
        }),
      },
    });
  });
  afterAll(async () => {
    await server?.stop();
    await catcher?.close();
    await db?.drop();
  });

  it("sends the link through the SMTP server, and it works", async () => {
    const { email, token: cookie } = await register(server);
    await server.idle();
    // registering mailed a verification link; verify, then ask for a reset
    expect(catcher.messages).toHaveLength(1);
    const verifyBody = catcher.messages[0].data
      .replace(/=\n/g, "")
      .replace(/=3D/g, "=");
    const verifyToken = /#verify=([A-Za-z0-9_-]{43})/.exec(verifyBody)[1];
    expect(
      (
        await server.api("POST", "/api/verify-email/confirm", {
          body: { token: verifyToken },
          ip: randomIp(),
        })
      ).json,
    ).toEqual({ verified: true });
    expect((await server.api("GET", "/api/me", { cookie })).json.verified).toBe(
      true,
    );
    catcher.messages.length = 0;
    const res = await server.api("POST", "/api/password-reset", {
      body: { email },
      ip: randomIp(),
    });
    expect(res.status).toBe(202);
    await server.idle();
    expect(catcher.messages).toHaveLength(1);
    const [message] = catcher.messages;
    expect(message.to).toEqual([`<${email}>`]);
    expect(message.data).toMatch(/^Subject: Reset your Town Square password$/m);
    expect(message.data).toMatch(/multipart\/alternative/);
    // quoted-printable may wrap the link: undo the soft line breaks
    const body = message.data.replace(/=\n/g, "").replace(/=3D/g, "=");
    const token = /#reset=([A-Za-z0-9_-]{43})/.exec(body)[1];
    expect(
      (
        await server.api("POST", "/api/password-reset/confirm", {
          body: { token, password: NEW_PASSWORD },
          ip: randomIp(),
        })
      ).status,
    ).toBe(204);
  });
});
