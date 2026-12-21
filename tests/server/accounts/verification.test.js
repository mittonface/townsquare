// @vitest-environment node
// Email verification (#331, ADR 0002 section 3 addendum) on a real
// Postgres: registering mails a link (with email on); the link verifies
// once, for 48 hours, without signing in; resending is limited and
// replaces the link; accounts made before email was on start unverified;
// reset links go only to verified addresses, with the same answer for
// verified, unverified and unknown ones.
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { createTestDatabase, describeDb } from "../db/helpers.js";
import {
  PASSWORD,
  createClock,
  randomIp,
  register,
  startAccountsServer,
  uniqueEmail,
} from "./helpers.js";

const require = createRequire(import.meta.url);
const { mailConfig } = require("../../../server/accounts/mailer.js");

const HOUR = 60 * 60 * 1000;
const SITE_URL = "https://play.example.com";
const MAIL = mailConfig({
  SMTP_HOST: "smtp.invalid",
  EMAIL_FROM: "noreply@example.com",
  SITE_URL,
});

function fakeTransport() {
  const sent = [];
  return {
    sent,
    async sendMail(message) {
      sent.push(message);
      return { messageId: `<${sent.length}@test>` };
    },
  };
}

const sha256 = (token) => crypto.createHash("sha256").update(token).digest();

/** The parts of a response an attacker could compare. */
function observable(res) {
  const {
    date, // eslint-disable-line no-unused-vars
    ...headers
  } = res.headers;
  return { status: res.status, headers, text: res.text };
}

describeDb("email verification", () => {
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
  });

  /** The emails sent to `email` with this kind of link, oldest first. */
  const mailsTo = (email, kind = "verify") =>
    transport.sent.filter(
      (m) => m.to === email && m.text.includes(`/#${kind}=`),
    );
  const tokenIn = (message, kind = "verify") =>
    new RegExp(`#${kind}=([A-Za-z0-9_-]{43})\\b`).exec(message.text)[1];

  /** Register, and resolve to the account and the token it was mailed. */
  async function registered() {
    const result = await register(server);
    await server.idle();
    const mails = mailsTo(result.email);
    expect(mails).toHaveLength(1);
    return { ...result, verifyToken: tokenIn(mails[0]) };
  }

  const confirm = (token, options = {}) =>
    server.api("POST", "/api/verify-email/confirm", {
      body: { token },
      ip: randomIp(),
      ...options,
    });
  const resend = (cookie) =>
    server.api("POST", "/api/me/verify-email", {
      body: {},
      cookie,
      ip: randomIp(),
    });
  const me = async (cookie) =>
    (await server.api("GET", "/api/me", { cookie })).json;

  it("mails a link on registering; the account is unverified until it is used", async () => {
    const { email, account, token: cookie, verifyToken } = await registered();
    expect(account.verified).toBe(false);
    const [message] = mailsTo(email);
    expect(message).toMatchObject({
      from: "noreply@example.com",
      to: email,
      subject: "Confirm your email for Town Square",
    });
    expect(message.text).toContain(`${SITE_URL}/#verify=${verifyToken}`);
    expect(message.text).toMatch(/for 48 hours/);
    const { rows } = await db.pool.query(
      `SELECT token_hash, email_normalized, expires_at - created_at AS life
       FROM email_tokens WHERE account_id = $1 AND purpose = 'verify'`,
      [account.id],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].token_hash).toEqual(sha256(verifyToken));
    expect(rows[0].email_normalized).toBe(email);
    expect(rows[0].life.hours ?? rows[0].life.days * 24).toBe(48);
    expect((await me(cookie)).verified).toBe(false);
  });

  it("verifies once, without signing in, and the export says when", async () => {
    const { token: cookie, verifyToken } = await registered();
    const res = await confirm(verifyToken);
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ verified: true });
    expect(res.cookies).toEqual([]);
    expect((await me(cookie)).verified).toBe(true);
    const exported = await server.api("GET", "/api/me/export", { cookie });
    expect(exported.json.account.emailVerifiedAt).toBe(
      new Date(server.clock.now()).toISOString(),
    );
    // single use
    expect((await confirm(verifyToken)).json).toEqual({
      error: "invalid_verify_token",
      message: "This confirmation link has expired or has already been used",
    });
  });

  it("expires a link after 48 hours", async () => {
    const { token: cookie, verifyToken } = await registered();
    server.clock.advance(48 * HOUR);
    expect((await confirm(verifyToken)).json?.error).toBe(
      "invalid_verify_token",
    );
    expect((await me(cookie)).verified).toBe(false);
  });

  it("only verifies the address it was mailed to", async () => {
    const { account, token: cookie, verifyToken } = await registered();
    // there is no way to change an email yet; if there were, an old link
    // must not verify the new address
    const other = uniqueEmail("moved");
    await db.pool.query(
      "UPDATE accounts SET email = $2, email_normalized = $2 WHERE id = $1",
      [account.id, other],
    );
    expect((await confirm(verifyToken)).json?.error).toBe(
      "invalid_verify_token",
    );
    expect((await me(cookie)).verified).toBe(false);
  });

  it("sends a new link on request, replacing the old one, with a limit", async () => {
    const { email, token: cookie, verifyToken } = await registered();
    const res = await resend(cookie);
    expect(res.status).toBe(202);
    expect(res.json).toEqual({ verified: false });
    await server.idle();
    const mails = mailsTo(email);
    expect(mails).toHaveLength(2);
    const fresh = tokenIn(mails[1]);
    expect(fresh).not.toBe(verifyToken);
    expect((await confirm(verifyToken)).status).toBe(400);

    expect((await resend(cookie)).status).toBe(202);
    expect((await resend(cookie)).status).toBe(202);
    const limited = await resend(cookie);
    expect(limited.status).toBe(429);
    expect(limited.json?.error).toBe("too_many_attempts");
    await server.idle();
    expect(mailsTo(email)).toHaveLength(4);
    // the newest link works
    expect((await confirm(tokenIn(mailsTo(email).at(-1)))).status).toBe(200);
    // verified: nothing more to send
    server.clock.advance(HOUR);
    const done = await resend(cookie);
    expect(done.status).toBe(200);
    expect(done.json).toEqual({ verified: true });
    await server.idle();
    expect(mailsTo(email)).toHaveLength(4);
  });

  it("needs a sign-in to resend", async () => {
    expect(
      (
        await server.api("POST", "/api/me/verify-email", {
          body: {},
          ip: randomIp(),
        })
      ).status,
    ).toBe(401);
  });

  it("limits links used per client", async () => {
    const ip = randomIp();
    for (let i = 0; i < 10; i++) {
      expect((await confirm("a".repeat(43), { ip })).status).toBe(400);
    }
    expect((await confirm("a".repeat(43), { ip })).status).toBe(429);
  });

  it("mails reset links only to verified addresses, answering the same for all", async () => {
    const verified = await registered();
    expect((await confirm(verified.verifyToken)).status).toBe(200);
    const unverified = await registered();
    const ask = (email) =>
      server.api("POST", "/api/password-reset", {
        body: { email },
        ip: randomIp(),
      });
    const answers = [
      await ask(verified.email),
      await ask(unverified.email),
      await ask(uniqueEmail("nobody")),
    ];
    expect(answers[0].status).toBe(202);
    expect(observable(answers[1])).toEqual(observable(answers[0]));
    expect(observable(answers[2])).toEqual(observable(answers[0]));
    await server.idle();
    expect(mailsTo(verified.email, "reset")).toHaveLength(1);
    expect(mailsTo(unverified.email, "reset")).toHaveLength(0);
    // and the per-email limit is the same for each
    for (let i = 0; i < 2; i++) {
      await ask(verified.email);
      await ask(unverified.email);
    }
    const capped = [await ask(verified.email), await ask(unverified.email)];
    expect(capped.map((r) => r.status)).toEqual([429, 429]);
    expect(observable(capped[1])).toEqual(observable(capped[0]));
  });

  it("keeps the sign-in working when the server's mail ceiling is reached", async () => {
    await db.pool.query(
      `INSERT INTO login_throttle (key, failures, updated_at)
       VALUES ('global:email', 100, $1)`,
      [new Date(server.clock.now())],
    );
    const result = await register(server);
    expect(result.response.status).toBe(201);
    await server.idle();
    expect(mailsTo(result.email)).toHaveLength(0);
    expect(result.account.verified).toBe(false);
  });
});

describeDb("email verification: accounts made before email was on", () => {
  let db;
  afterAll(async () => {
    await db?.drop();
  });

  it("start unverified and verify with one request", async () => {
    db = await createTestDatabase();
    const clock = createClock();
    const before = await startAccountsServer(db, { clock });
    const old = await register(before);
    await before.stop();
    expect(old.account.verified).toBe(false);

    const transport = fakeTransport();
    const server = await startAccountsServer(db, {
      clock,
      server: { mail: MAIL, mailTransport: transport },
    });
    try {
      const login = await server.api("POST", "/api/login", {
        body: { email: old.email, password: PASSWORD },
        ip: randomIp(),
      });
      expect(login.json.verified).toBe(false);
      const cookie = login.cookies.find(
        (c) => c.name === "__Host-ts_session",
      ).value;
      expect(
        (
          await server.api("POST", "/api/me/verify-email", {
            body: {},
            cookie,
            ip: randomIp(),
          })
        ).status,
      ).toBe(202);
      await server.idle();
      expect(transport.sent).toHaveLength(1);
      const token = /#verify=([A-Za-z0-9_-]{43})/.exec(
        transport.sent[0].text,
      )[1];
      expect(
        (
          await server.api("POST", "/api/verify-email/confirm", {
            body: { token },
            ip: randomIp(),
          })
        ).status,
      ).toBe(200);
    } finally {
      await server.stop();
    }
  });
});
