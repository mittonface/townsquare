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
  SMTP_VARS,
  createMailer,
  mailConfig,
  resetEmail,
  resetLink,
  transportOptions,
} = require("../../../server/accounts/mailer.js");
const { ConfigError, loadConfig } = require("../../../server/config.js");
const { checkConfig } = require("../../../server/checkConfig.js");

const SMTP = {
  SMTP_HOST: "smtp.example.com",
  SMTP_FROM: "Town Square <noreply@example.com>",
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
  it("is off when no SMTP_* is set, empty strings included (compose)", () => {
    expect(mailConfig({})).toBeUndefined();
    expect(
      mailConfig(Object.fromEntries(SMTP_VARS.map((name) => [name, ""]))),
    ).toBeUndefined();
    // SITE_URL and SITE_NAME alone don't switch it on
    expect(
      mailConfig({ SITE_URL: "https://x.example", SITE_NAME: "X" }),
    ).toBeUndefined();
    expect(loadConfig({ NODE_ENV: "development" }).mail).toBeUndefined();
  });

  it("reads a full configuration, with defaults for the rest", () => {
    expect(mailConfig(SMTP)).toEqual({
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
    expect(mailConfig({ ...SMTP, SMTP_FROM: "a@b.example" }).from).toBe(
      "a@b.example",
    );
  });

  it("refuses a half-set configuration, naming every problem", () => {
    expect(problemsOf({ SMTP_USER: "u" })).toEqual([
      expect.stringMatching(/SMTP_HOST must be set/),
      expect.stringMatching(/SMTP_USER and SMTP_PASSWORD must be set together/),
      expect.stringMatching(/SMTP_FROM must be set/),
      expect.stringMatching(/SITE_URL must be set/),
    ]);
    expect(
      problemsOf({
        ...SMTP,
        SMTP_TLS: "ssl",
        SMTP_PORT: "70000",
        SMTP_FROM: "not an address",
        SITE_URL: "http://play.example.com",
        SITE_NAME: "x".repeat(61),
      }),
    ).toEqual([
      expect.stringMatching(/SMTP_TLS must be tls, starttls or none/),
      expect.stringMatching(/SMTP_PORT must be a port number/),
      expect.stringMatching(/SMTP_FROM must be an email address/),
      expect.stringMatching(/SITE_URL must be the app's https address/),
      expect.stringMatching(/SITE_NAME must be at most 60/),
    ]);
    // header injection
    expect(
      problemsOf({ ...SMTP, SMTP_FROM: "a@b.example\r\nBcc: x@y.example" }),
    ).toEqual([expect.stringMatching(/control character/)]);
    expect(
      problemsOf({ ...SMTP, SITE_URL: "https://play.example.com/?a=1" }),
    ).toEqual([expect.stringMatching(/no query/)]);
    // http only in development
    expect(
      mailConfig({ ...SMTP, SITE_URL: "http://localhost:5173" }, true).siteUrl,
    ).toBe("http://localhost:5173");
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
      expect.stringMatching(/SMTP_FROM must be set/),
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
    const link = resetLink("https://play.example.com", "a".repeat(43));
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

  it("logs in and sends from SMTP_FROM", async () => {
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
    const [result] = ok.results.filter((r) => r.check === "reset emails");
    expect(result).toMatchObject({
      status: "ok",
      message: expect.stringMatching(
        /^127\.0\.0\.1:\d+ \(none\) accepted the connection and the login; links go to https:\/\/play\.example\.com$/,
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
    expect(
      refused.results.find((r) => r.check === "reset emails"),
    ).toMatchObject({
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
    expect(
      closed.results.find((r) => r.check === "reset emails"),
    ).toMatchObject({ status: "error", fix: expect.any(String) });
    const off = await checkConfig(production);
    expect(off.results.find((r) => r.check === "reset emails")).toMatchObject({
      status: "skip",
      message: expect.stringMatching(/admin\.js/),
    });
  });
});
