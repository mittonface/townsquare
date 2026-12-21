// @vitest-environment node
// Password-reset email settings and messages (#331, server/accounts/
// mailer.js): off by default, every problem named, the SMTP options
// nodemailer gets, the message's text and HTML, and --check-config's SMTP
// check against a real (tiny) SMTP server.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { startSmtpCatcher } from "./smtpCatcher.js";

const require = createRequire(import.meta.url);
const {
  EMAIL_VARS,
  sesStatus,
  verifyEmail,
  createMailer,
  mailConfig,
  resetEmail,
  emailLink,
  transportOptions,
} = require("../../../server/accounts/mailer.js");
const { ConfigError, loadConfig } = require("../../../server/config.js");
const { checkConfig } = require("../../../server/checkConfig.js");

const SMTP = {
  SMTP_HOST: "smtp.example.com",
  EMAIL_FROM: "Town Square <noreply@example.com>",
  SITE_URL: "https://play.example.com/",
};
const production = {
  NODE_ENV: "production",
  TLS: "off",
  TRUST_PROXY: "1",
  ALLOWED_ORIGINS: "https://play.example.com",
};

/** mailConfig's problems, or [] if none. */
function problemsOf(env) {
  try {
    mailConfig(env);
    return [];
  } catch (error) {
    return error.problems;
  }
}

describe("mailConfig", () => {
  it("is off when no email setting is set, empty strings included (compose)", () => {
    expect(mailConfig({})).toBeUndefined();
    expect(
      mailConfig(Object.fromEntries(EMAIL_VARS.map((name) => [name, ""]))),
    ).toBeUndefined();
    // AWS_REGION is set on every AWS task: it switches nothing on
    expect(mailConfig({ AWS_REGION: "ca-central-1" })).toBeUndefined();
    // SITE_URL and SITE_NAME alone don't switch it on
    expect(
      mailConfig({ SITE_URL: "https://x.example", SITE_NAME: "X" }),
    ).toBeUndefined();
    expect(loadConfig({ NODE_ENV: "development" }).mail).toBeUndefined();
  });

  it("reads a full configuration, with defaults for the rest", () => {
    expect(mailConfig(SMTP)).toEqual({
      transport: "smtp",
      host: "smtp.example.com",
      port: 587,
      tls: "starttls",
      from: "Town Square <noreply@example.com>",
      siteUrl: "https://play.example.com",
      siteName: "Town Square",
    });
    expect(
      mailConfig({
        ...SMTP,
        SMTP_PORT: "465",
        SMTP_USER: "apikey",
        SMTP_PASSWORD: "hunter2",
        SITE_NAME: "  Ottawa Plays  ",
        SITE_URL: "https://example.com/botc",
      }),
    ).toMatchObject({
      port: 465,
      tls: "tls",
      auth: { user: "apikey", pass: "hunter2" },
      siteName: "Ottawa Plays",
      siteUrl: "https://example.com/botc",
    });
    expect(mailConfig({ ...SMTP, SMTP_TLS: "tls" }).port).toBe(465);
    expect(mailConfig({ ...SMTP, SMTP_TLS: "none" }).port).toBe(25);
    expect(
      mailConfig({ ...SMTP, SMTP_TLS: "starttls", SMTP_PORT: "2525" }),
    ).toMatchObject({ tls: "starttls", port: 2525 });
    expect(mailConfig({ ...SMTP, EMAIL_FROM: "a@b.example" }).from).toBe(
      "a@b.example",
    );
  });

  it("refuses a half-set configuration, naming every problem", () => {
    expect(problemsOf({ SMTP_USER: "u" })).toEqual([
      expect.stringMatching(/SMTP_HOST must be set/),
      expect.stringMatching(/SMTP_USER and SMTP_PASSWORD must be set together/),
      expect.stringMatching(/EMAIL_FROM must be set/),
      expect.stringMatching(/SITE_URL must be set/),
    ]);
    expect(
      problemsOf({
        ...SMTP,
        SMTP_TLS: "ssl",
        SMTP_PORT: "70000",
        EMAIL_FROM: "not an address",
        SITE_URL: "http://play.example.com",
        SITE_NAME: "x".repeat(61),
      }),
    ).toEqual([
      expect.stringMatching(/SMTP_TLS must be tls, starttls or none/),
      expect.stringMatching(/SMTP_PORT must be a port number/),
      expect.stringMatching(/EMAIL_FROM must be an email address/),
      expect.stringMatching(/SITE_URL must be the app's https address/),
      expect.stringMatching(/SITE_NAME must be at most 60/),
    ]);
    // header injection
    expect(
      problemsOf({ ...SMTP, EMAIL_FROM: "a@b.example\r\nBcc: x@y.example" }),
    ).toEqual([expect.stringMatching(/control character/)]);
    expect(
      problemsOf({ ...SMTP, SITE_URL: "https://play.example.com/?a=1" }),
    ).toEqual([expect.stringMatching(/no query/)]);
    // http only in development
    expect(
      mailConfig({ ...SMTP, SITE_URL: "http://localhost:5173" }, true).siteUrl,
    ).toBe("http://localhost:5173");
  });

  it("reads SES: EMAIL_TRANSPORT=ses with a region", () => {
    const ses = {
      EMAIL_TRANSPORT: "ses",
      EMAIL_FROM: "noreply@example.com",
      SITE_URL: "https://play.example.com",
    };
    expect(mailConfig({ ...ses, AWS_REGION: "ca-central-1" })).toEqual({
      transport: "ses",
      region: "ca-central-1",
      from: "noreply@example.com",
      siteUrl: "https://play.example.com",
      siteName: "Town Square",
    });
    // SES_REGION wins over the task's AWS_REGION
    expect(
      mailConfig({ ...ses, AWS_REGION: "us-east-1", SES_REGION: "eu-west-1" })
        .region,
    ).toBe("eu-west-1");
    expect(problemsOf(ses)).toEqual([
      expect.stringMatching(/EMAIL_TRANSPORT=ses needs SES_REGION/),
    ]);
    expect(
      problemsOf({ ...ses, SES_REGION: "Canada", SMTP_HOST: "smtp.x" }),
    ).toEqual([
      expect.stringMatching(/EMAIL_TRANSPORT=ses .*unset SMTP_HOST/),
      expect.stringMatching(/SES_REGION must be an AWS region/),
    ]);
    expect(problemsOf({ ...ses, EMAIL_TRANSPORT: "sendmail" })).toEqual([
      expect.stringMatching(/EMAIL_TRANSPORT must be smtp or ses/),
      expect.stringMatching(/SMTP_HOST must be set/),
    ]);
    // EMAIL_FROM alone: SMTP, which needs its host
    expect(
      problemsOf({ EMAIL_FROM: "a@b.example", SITE_URL: "https://x.example" }),
    ).toEqual([expect.stringMatching(/SMTP_HOST must be set/)]);
  });

  it("stops the server starting, alongside the other settings", () => {
    let error;
    try {
      loadConfig({ ...production, PORT: "nope", SMTP_HOST: "smtp.x" });
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(ConfigError);
    expect(error.problems).toEqual([
      expect.stringMatching(/PORT must be/),
      expect.stringMatching(/EMAIL_FROM must be set/),
      expect.stringMatching(/SITE_URL must be set/),
    ]);
  });

  it("gives nodemailer the TLS mode asked for, never a plain-text fallback", () => {
    const options = (env) => transportOptions(mailConfig({ ...SMTP, ...env }));
    expect(options({ SMTP_TLS: "tls" })).toMatchObject({
      port: 465,
      secure: true,
      requireTLS: false,
      ignoreTLS: false,
    });
    expect(options({})).toMatchObject({
      port: 587,
      secure: false,
      requireTLS: true,
      ignoreTLS: false,
    });
    expect(options({ SMTP_TLS: "none" })).toMatchObject({
      port: 25,
      secure: false,
      requireTLS: false,
      ignoreTLS: true,
    });
    expect(options({ SMTP_USER: "u", SMTP_PASSWORD: "p" }).auth).toEqual({
      user: "u",
      pass: "p",
    });
    expect(options({}).auth).toBeUndefined();
    expect(options({}).connectionTimeout).toBeGreaterThan(0);
  });
});

describe("the reset email", () => {
  it("has the link in its text and HTML, the site name escaped", () => {
    const link = emailLink("https://play.example.com", "reset", "a".repeat(43));
    expect(link).toBe(`https://play.example.com/#reset=${"a".repeat(43)}`);
    const { subject, text, html } = resetEmail({
      siteName: `Tom & "Jerry's" <BotC>`,
      siteUrl: "https://play.example.com",
      link,
      minutes: 30,
    });
    expect(subject).toBe(`Reset your Tom & "Jerry's" <BotC> password`);
    expect(text).toContain(`\n${link}\n`);
    expect(text).toMatch(/for 30 minutes/);
    expect(text).toMatch(/ignore this email/);
    expect(html).toContain(`href="${link}"`);
    expect(html).toContain("Tom &amp; &quot;Jerry&#39;s&quot; &lt;BotC&gt;");
    expect(html).not.toContain("<BotC>");
  });
});

describe("the verification email", () => {
  it("has the link in its text and HTML, with how long it works", () => {
    const link = emailLink(
      "https://play.example.com",
      "verify",
      "b".repeat(43),
    );
    expect(link).toBe(`https://play.example.com/#verify=${"b".repeat(43)}`);
    const { subject, text, html } = verifyEmail({
      siteName: "A <b>",
      siteUrl: "https://play.example.com",
      link,
      hours: 48,
    });
    expect(subject).toBe("Confirm your email for A <b>");
    expect(text).toContain(`\n${link}\n`);
    expect(text).toMatch(/for 48 hours/);
    expect(html).toContain(`href="${link}"`);
    expect(html).toContain("A &lt;b&gt;");
  });
});

/**
 * A stand-in SESv2 client: answers GetAccount and GetEmailIdentity from
 * `state`, records SendEmail commands.
 */
function fakeSes(state = {}) {
  const sent = [];
  return {
    sent,
    config: { region: async () => "ca-central-1" },
    async send(command) {
      const name = command.constructor.name;
      if (state.fail) throw state.fail;
      if (name === "GetAccountCommand") {
        return {
          SendingEnabled: state.sendingEnabled ?? true,
          ProductionAccessEnabled: state.production ?? true,
        };
      }
      if (name === "GetEmailIdentityCommand") {
        const identity = command.input.EmailIdentity;
        if (!(identity in (state.identities ?? {}))) {
          throw Object.assign(new Error("not found"), {
            name: "NotFoundException",
          });
        }
        return { VerifiedForSendingStatus: state.identities[identity] };
      }
      if (name === "SendEmailCommand") {
        sent.push(command.input);
        return { MessageId: `m${sent.length}` };
      }
      throw new Error(`unexpected ${name}`);
    },
  };
}

describe("sending through SES", () => {
  const SES = {
    ...production,
    EMAIL_TRANSPORT: "ses",
    SES_REGION: "ca-central-1",
    EMAIL_FROM: "Town Square <noreply@example.com>",
    SITE_URL: "https://play.example.com",
  };
  const sesResult = async (state) =>
    (await checkConfig(SES, { sesClient: fakeSes(state) })).results.find(
      (r) => r.check === "email",
    );

  it("sends the raw message from EMAIL_FROM through the SESv2 API", async () => {
    const client = fakeSes();
    const mailer = createMailer(mailConfig(SES), { sesClient: client });
    await mailer.send({
      to: "alice@example.com",
      subject: "Hello",
      text: "Hi",
      html: "<p>Hi</p>",
    });
    expect(client.sent).toHaveLength(1);
    const raw = Buffer.from(client.sent[0].Content.Raw.Data).toString();
    expect(raw).toMatch(/^From: Town Square <noreply@example\.com>\r$/m);
    expect(raw).toMatch(/^To: alice@example\.com\r$/m);
    expect(raw).toMatch(/^Subject: Hello\r$/m);
  });

  it("--check-config: a verified domain, out of the sandbox, passes without sending", async () => {
    const client = fakeSes({ identities: { "example.com": true } });
    expect(
      await sesStatus(client, "Town Square <noreply@example.com>"),
    ).toEqual({
      sendingEnabled: true,
      production: true,
      identity: "example.com",
      verified: true,
    });
    expect(client.sent).toEqual([]);
    expect(
      await sesResult({ identities: { "example.com": true } }),
    ).toMatchObject({
      status: "ok",
      message: expect.stringMatching(
        /^SES in ca-central-1: example\.com is verified/,
      ),
    });
    // the address itself is enough too
    expect(
      await sesResult({ identities: { "noreply@example.com": true } }),
    ).toMatchObject({ status: "ok" });
  });

  it("--check-config names what SES lacks", async () => {
    expect(await sesResult({ identities: {} })).toMatchObject({
      status: "error",
      message: expect.stringMatching(/nor its domain is an SES identity/),
    });
    expect(
      await sesResult({ identities: { "example.com": false } }),
    ).toMatchObject({
      status: "error",
      message: expect.stringMatching(/example\.com isn't verified yet/),
    });
    expect(
      await sesResult({
        identities: { "example.com": true },
        production: false,
      }),
    ).toMatchObject({
      status: "warn",
      fix: expect.stringMatching(/production access/),
    });
    expect(
      await sesResult({
        identities: { "example.com": true },
        sendingEnabled: false,
      }),
    ).toMatchObject({
      status: "error",
      message: expect.stringMatching(/paused/),
    });
    expect(
      await sesResult({
        fail: Object.assign(new Error("denied"), {
          name: "AccessDeniedException",
        }),
      }),
    ).toMatchObject({
      status: "error",
      fix: expect.stringMatching(/ses:GetAccount/),
    });
  });
});

describe("sending through SMTP", () => {
  let catcher;
  beforeAll(async () => {
    catcher = await startSmtpCatcher({ auth: { user: "u", pass: "p" } });
  });
  afterAll(() => catcher?.close());

  const config = (env = {}) =>
    mailConfig({
      ...SMTP,
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: String(catcher.port),
      SMTP_TLS: "none",
      SMTP_USER: "u",
      SMTP_PASSWORD: "p",
      ...env,
    });

  it("logs in and sends from EMAIL_FROM", async () => {
    const mailer = createMailer(config());
    try {
      await mailer.send({
        to: "alice@example.com",
        subject: "Hello",
        text: "Hi",
        html: "<p>Hi</p>",
      });
    } finally {
      mailer.close();
    }
    const message = catcher.messages.at(-1);
    expect(message.from).toBe("<noreply@example.com>");
    expect(message.to).toEqual(["<alice@example.com>"]);
    expect(message.data).toMatch(/^Subject: Hello$/m);
    expect(message.data).toMatch(/^From: Town Square <noreply@example.com>$/m);
    expect(catcher.logins).toContain("u");
  });

  it("--check-config logs in without sending anything", async () => {
    const sent = catcher.messages.length;
    const env = {
      ...production,
      ...SMTP,
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: String(catcher.port),
      SMTP_TLS: "none",
      SMTP_USER: "u",
      SMTP_PASSWORD: "p",
    };
    const ok = await checkConfig(env);
    const [result] = ok.results.filter((r) => r.check === "email");
    expect(result).toMatchObject({
      status: "ok",
      message: expect.stringMatching(
        /^SMTP 127\.0\.0\.1:\d+ \(none\) accepted the connection and the login; links go to https:\/\/play\.example\.com$/,
      ),
    });
    // the plain-text password over the network is a warning
    expect(ok.results).toContainEqual(
      expect.objectContaining({
        check: "settings",
        status: "warn",
        message: expect.stringMatching(/SMTP_TLS=none with SMTP_USER/),
      }),
    );
    expect(JSON.stringify(ok)).not.toMatch(/SMTP_PASSWORD=p\b|"p"/);

    const refused = await checkConfig({ ...env, SMTP_PASSWORD: "wrong" });
    expect(refused.results.find((r) => r.check === "email")).toMatchObject({
      status: "error",
      fix: expect.stringMatching(/refused the login/),
    });
    expect(catcher.messages.length).toBe(sent);
  });

  it("--check-config names a closed port, and skips when off", async () => {
    const closed = await checkConfig({
      ...production,
      ...SMTP,
      SMTP_HOST: "127.0.0.1",
      SMTP_PORT: "1",
      SMTP_TLS: "none",
    });
    expect(closed.results.find((r) => r.check === "email")).toMatchObject({
      status: "error",
      fix: expect.any(String),
    });
    const off = await checkConfig(production);
    expect(off.results.find((r) => r.check === "email")).toMatchObject({
      status: "skip",
      message: expect.stringMatching(/admin\.js/),
    });
  });
});
