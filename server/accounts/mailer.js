// Email, for password resets only (#331, ADR 0002 section 3 addendum).
// Optional and off by default: the server sends mail only when SMTP_HOST is
// set. Without it, nothing here runs, the reset endpoints don't exist (404)
// and the operator tool (admin.js reset-password) is the only reset.
//
// - mailConfig(env): the SMTP_* settings (and SITE_URL, SITE_NAME for the
//   links and wording), checked at start and by --check-config;
// - createMailer(mail): sends through nodemailer's SMTP transport, or a
//   transport tests pass in;
// - resetEmail(): the message, as plain text and simple HTML.
const nodemailer = require("nodemailer");

/** Variables that switch email on: setting any of them needs the rest. */
const SMTP_VARS = [
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_USER",
  "SMTP_PASSWORD",
  "SMTP_FROM",
  "SMTP_TLS",
];
/** SMTP_TLS: implicit TLS (465), STARTTLS (587) or none (a local relay). */
const TLS_MODES = ["tls", "starttls", "none"];
const DEFAULT_PORTS = { tls: 465, starttls: 587, none: 25 };
const DEFAULT_SITE_NAME = "Town Square";
const SITE_NAME_MAX = 60;
/** How long a connection may take (ms), so a dead relay doesn't pile up. */
const TIMEOUTS = {
  connectionTimeout: 10_000,
  greetingTimeout: 10_000,
  socketTimeout: 20_000,
};

// x@y.z, as inputs.js accepts emails, alone or as "Name <x@y.z>"
const ADDRESS = /^[^\s@<>"]+@[^\s@.<>"]+(\.[^\s@.<>"]+)+$/u;
const NAMED_ADDRESS = /^([^<>\r\n]*?)\s*<([^<>\s]+)>$/u;
// control characters (CR and LF above all: header injection)
const CONTROL = /\p{Cc}/u;

const set = (value) => value !== undefined && value !== "";

/** SMTP_FROM: an address, or "Name <address>". Throws if neither. */
function parseFrom(value) {
  const from = value.trim();
  if (CONTROL.test(from)) throw new Error("SMTP_FROM has a control character");
  const named = NAMED_ADDRESS.exec(from);
  const address = named ? named[2] : from;
  if (!ADDRESS.test(address)) {
    throw new Error(
      `SMTP_FROM must be an email address, or "Name <address>" (got ${JSON.stringify(value)})`,
    );
  }
  return from;
}

/** SITE_URL: the address of the app, with no trailing slash. */
function parseSiteUrl(value, development) {
  let url;
  try {
    url = new URL(value);
  } catch {
    url = null;
  }
  const allowed = development ? ["https:", "http:"] : ["https:"];
  if (!url || !allowed.includes(url.protocol)) {
    throw new Error(
      `SITE_URL must be the app's ${development ? "http(s)" : "https"} address, e.g. https://play.example.com (got ${JSON.stringify(value)})`,
    );
  }
  if (url.search || url.hash || url.username || url.password) {
    throw new Error(
      "SITE_URL must be the app's address only: no query, #fragment or user",
    );
  }
  return url.href.replace(/\/+$/, "");
}

/**
 * The email settings, or undefined when email is off (no SMTP_* set).
 * Setting any SMTP_* needs SMTP_HOST, SMTP_FROM and SITE_URL: a half-set
 * configuration is an error, not a silent "off". Throws with every problem
 * in one message.
 * @returns {undefined | {host: string, port: number,
 *   tls: "tls" | "starttls" | "none", auth?: {user: string, pass: string},
 *   from: string, siteUrl: string, siteName: string}}
 */
function mailConfig(env, development = env.NODE_ENV === "development") {
  if (!SMTP_VARS.some((name) => set(env[name]))) return undefined;
  const problems = [];
  const attempt = (fn) => {
    try {
      return fn();
    } catch (error) {
      problems.push(error.message);
      return undefined;
    }
  };

  if (!set(env.SMTP_HOST)) {
    problems.push(
      "SMTP_HOST must be set to send email (or unset every SMTP_*)",
    );
  }
  let tls = env.SMTP_TLS || undefined;
  if (tls !== undefined && !TLS_MODES.includes(tls)) {
    problems.push(
      `SMTP_TLS must be tls, starttls or none, got ${JSON.stringify(tls)}`,
    );
    tls = undefined;
  }
  let port;
  if (set(env.SMTP_PORT)) {
    port = Number(env.SMTP_PORT);
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      problems.push(`SMTP_PORT must be a port number, got "${env.SMTP_PORT}"`);
      port = undefined;
    }
  }
  // unset, each follows the other: 465 is implicit TLS, else STARTTLS
  tls ??= port === 465 ? "tls" : "starttls";
  port ??= DEFAULT_PORTS[tls];
  if (set(env.SMTP_USER) !== set(env.SMTP_PASSWORD)) {
    problems.push(
      "SMTP_USER and SMTP_PASSWORD must be set together (or neither, for a relay that needs no login)",
    );
  }
  let from;
  if (set(env.SMTP_FROM)) {
    from = attempt(() => parseFrom(env.SMTP_FROM));
  } else {
    problems.push(
      'SMTP_FROM must be set: the sender, e.g. "Town Square <noreply@example.com>"',
    );
  }
  let siteUrl;
  if (set(env.SITE_URL)) {
    siteUrl = attempt(() => parseSiteUrl(env.SITE_URL, development));
  } else {
    problems.push(
      "SITE_URL must be set with SMTP_*: the app's address, for the links in emails (e.g. https://play.example.com)",
    );
  }
  const siteName = (env.SITE_NAME ?? "").trim() || DEFAULT_SITE_NAME;
  if ([...siteName].length > SITE_NAME_MAX || CONTROL.test(siteName)) {
    problems.push(
      `SITE_NAME must be at most ${SITE_NAME_MAX} characters, with no control characters`,
    );
  }
  if (problems.length) {
    throw Object.assign(new Error(problems.join("; ")), { problems });
  }
  return {
    host: env.SMTP_HOST.trim(),
    port,
    tls,
    ...(set(env.SMTP_USER)
      ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } }
      : {}),
    from,
    siteUrl,
    siteName,
  };
}

/** nodemailer's SMTP options for a mailConfig(). */
function transportOptions(mail) {
  return {
    host: mail.host,
    port: mail.port,
    // implicit TLS from the start; or STARTTLS, required (never falling back
    // to plain text); or plain text for a local relay
    secure: mail.tls === "tls",
    requireTLS: mail.tls === "starttls",
    ignoreTLS: mail.tls === "none",
    ...(mail.auth ? { auth: { ...mail.auth } } : {}),
    ...TIMEOUTS,
  };
}

/**
 * @param {NonNullable<ReturnType<typeof mailConfig>>} mail
 * @param {object} [options]
 * @param {{sendMail: Function, verify?: Function, close?: Function}} [options.transport]
 *   **tests only**: replaces the SMTP transport
 */
function createMailer(mail, { transport } = {}) {
  const smtp = transport ?? nodemailer.createTransport(transportOptions(mail));
  return {
    siteUrl: mail.siteUrl,
    siteName: mail.siteName,
    /** Send `{ to, subject, text, html }` from SMTP_FROM. */
    send: (message) => smtp.sendMail({ from: mail.from, ...message }),
    /** Connect and log in (EHLO, STARTTLS, AUTH) without sending anything. */
    verify: () => (smtp.verify ? smtp.verify() : Promise.resolve(true)),
    close: () => smtp.close?.(),
  };
}

const HTML_ESCAPES = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};
const escapeHtml = (text) => text.replace(/[&<>"']/g, (c) => HTML_ESCAPES[c]);

/**
 * The reset email: plain text and simple HTML. `link` carries the token in
 * its #fragment, which browsers never send to a server or in a Referer.
 */
function resetEmail({ siteName, siteUrl, link, minutes }) {
  const subject = `Reset your ${siteName} password`;
  const text = [
    `Someone (hopefully you) asked to reset the password of your ${siteName} account.`,
    "",
    "To choose a new password, open this link:",
    "",
    link,
    "",
    `It works once, for ${minutes} minutes. Using it signs your account out everywhere.`,
    "",
    "If you didn't ask for this, ignore this email: your password stays as it is.",
    "",
    `-- ${siteName}, ${siteUrl}`,
    "",
  ].join("\n");
  const name = escapeHtml(siteName);
  const href = escapeHtml(link);
  const html = `<!doctype html>
<html>
<body style="font-family: sans-serif; line-height: 1.5; color: #222;">
<p>Someone (hopefully you) asked to reset the password of your ${name} account.</p>
<p><a href="${href}" style="display: inline-block; padding: 8px 16px; background: #1f65ff; color: #fff; text-decoration: none; border-radius: 6px;">Choose a new password</a></p>
<p>Or copy this link into your browser:<br><a href="${href}">${href}</a></p>
<p>It works once, for ${minutes} minutes. Using it signs your account out everywhere.</p>
<p>If you didn't ask for this, ignore this email: your password stays as it is.</p>
<p style="color: #777;">${name}, <a href="${escapeHtml(siteUrl)}" style="color: #777;">${escapeHtml(siteUrl)}</a></p>
</body>
</html>
`;
  return { subject, text, html };
}

/** The link in a reset email for `token`. */
function resetLink(siteUrl, token) {
  return `${siteUrl}/#reset=${token}`;
}

module.exports = {
  DEFAULT_SITE_NAME,
  SMTP_VARS,
  createMailer,
  mailConfig,
  resetEmail,
  resetLink,
  transportOptions,
};
