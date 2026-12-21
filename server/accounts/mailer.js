// Email (#331, ADR 0002 section 3 addendum): password-reset links and
// address verification. Optional and off by default: the server sends mail
// only with a transport configured. Without one, nothing here runs, the
// email endpoints don't exist (404), accounts are never asked to verify,
// and the operator tool (admin.js reset-password) is the only reset.
//
// Two transports, both through nodemailer:
// - `smtp` (SMTP_HOST, ...): any mail provider or relay. Chosen when any
//   SMTP_* is set, or with EMAIL_TRANSPORT=smtp;
// - `ses` (EMAIL_TRANSPORT=ses): Amazon SES's v2 API with the default AWS
//   credential chain (a task role, AWS_ACCESS_KEY_ID, ...), in SES_REGION
//   or AWS_REGION.
//
// - mailConfig(env): the settings (with EMAIL_FROM, SITE_URL and SITE_NAME
//   for the sender, links and wording), checked at start and by
//   --check-config;
// - createMailer(mail): sends through the transport, or one tests pass in;
// - sesStatus(): what --check-config reports for SES, without sending;
// - resetEmail(), verifyEmail(): the messages, plain text and simple HTML.
const nodemailer = require("nodemailer");

/** SMTP variables: setting any of them chooses SMTP and needs the rest. */
const SMTP_VARS = [
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_USER",
  "SMTP_PASSWORD",
  "SMTP_TLS",
];
/** Variables that switch email on (SITE_URL and SITE_NAME alone don't). */
const EMAIL_VARS = ["EMAIL_TRANSPORT", "EMAIL_FROM", ...SMTP_VARS];
const TRANSPORTS = ["smtp", "ses"];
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
// an AWS region: us-east-1, ca-central-1, ap-southeast-2, us-gov-west-1
const REGION = /^[a-z]{2}(-[a-z]+)+-\d+$/;

// x@y.z, as inputs.js accepts emails, alone or as "Name <x@y.z>"
const ADDRESS = /^[^\s@<>"]+@[^\s@.<>"]+(\.[^\s@.<>"]+)+$/u;
const NAMED_ADDRESS = /^([^<>\r\n]*?)\s*<([^<>\s]+)>$/u;
// control characters (CR and LF above all: header injection)
const CONTROL = /\p{Cc}/u;

const set = (value) => value !== undefined && value !== "";

/** EMAIL_FROM: an address, or "Name <address>". Throws if neither. */
function parseFrom(value) {
  const from = value.trim();
  if (CONTROL.test(from)) throw new Error("EMAIL_FROM has a control character");
  const named = NAMED_ADDRESS.exec(from);
  const address = named ? named[2] : from;
  if (!ADDRESS.test(address)) {
    throw new Error(
      `EMAIL_FROM must be an email address, or "Name <address>" (got ${JSON.stringify(value)})`,
    );
  }
  return from;
}

/** The bare address of an EMAIL_FROM. */
function fromAddress(from) {
  return NAMED_ADDRESS.exec(from)?.[2] ?? from;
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

/** The SMTP settings, adding what's wrong to `problems`. */
function smtpSettings(env, problems) {
  if (!set(env.SMTP_HOST)) {
    problems.push(
      "SMTP_HOST must be set to send email by SMTP (or unset every SMTP_*)",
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
  return {
    host: (env.SMTP_HOST ?? "").trim(),
    port,
    tls,
    ...(set(env.SMTP_USER)
      ? { auth: { user: env.SMTP_USER, pass: env.SMTP_PASSWORD } }
      : {}),
  };
}

/** The SES settings, adding what's wrong to `problems`. */
function sesSettings(env, problems) {
  const stray = SMTP_VARS.filter((name) => set(env[name]));
  if (stray.length) {
    problems.push(
      `EMAIL_TRANSPORT=ses sends through Amazon SES: unset ${stray.join(", ")}`,
    );
  }
  const region = env.SES_REGION || env.AWS_REGION || "";
  if (!region) {
    problems.push(
      "EMAIL_TRANSPORT=ses needs SES_REGION (or AWS_REGION): the region your SES identity is in, e.g. ca-central-1",
    );
  } else if (!REGION.test(region)) {
    problems.push(
      `SES_REGION must be an AWS region such as ca-central-1, got ${JSON.stringify(region)}`,
    );
  }
  return { region };
}

/**
 * The email settings, or undefined when email is off (none of EMAIL_VARS
 * set). The transport is EMAIL_TRANSPORT, else smtp. Either needs
 * EMAIL_FROM and SITE_URL, and its own settings: a half-set configuration
 * is an error, not a silent "off". Throws with every problem
 * (`error.problems`).
 * @returns {undefined | {transport: "smtp" | "ses", host?: string,
 *   port?: number, tls?: "tls" | "starttls" | "none",
 *   auth?: {user: string, pass: string}, region?: string, from: string,
 *   siteUrl: string, siteName: string}}
 */
function mailConfig(env, development = env.NODE_ENV === "development") {
  if (!EMAIL_VARS.some((name) => set(env[name]))) return undefined;
  const problems = [];
  const attempt = (fn) => {
    try {
      return fn();
    } catch (error) {
      problems.push(error.message);
      return undefined;
    }
  };

  let transport = env.EMAIL_TRANSPORT || "smtp";
  if (!TRANSPORTS.includes(transport)) {
    problems.push(
      `EMAIL_TRANSPORT must be smtp or ses, got ${JSON.stringify(transport)}`,
    );
    transport = "smtp";
  }
  const settings =
    transport === "ses"
      ? sesSettings(env, problems)
      : smtpSettings(env, problems);
  let from;
  if (set(env.EMAIL_FROM)) {
    from = attempt(() => parseFrom(env.EMAIL_FROM));
  } else {
    problems.push(
      'EMAIL_FROM must be set: the sender, e.g. "Town Square <noreply@example.com>"',
    );
  }
  let siteUrl;
  if (set(env.SITE_URL)) {
    siteUrl = attempt(() => parseSiteUrl(env.SITE_URL, development));
  } else {
    problems.push(
      "SITE_URL must be set to send email: the app's address, for the links in emails (e.g. https://play.example.com)",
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
  return { transport, ...settings, from, siteUrl, siteName };
}

/** Where mail goes, for logs and --check-config: never a secret. */
function describeMail(mail) {
  return mail.transport === "ses"
    ? `SES in ${mail.region}`
    : `SMTP ${mail.host}:${mail.port} (${mail.tls})`;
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

/** An SESv2 client for `mail.region`, with the default credential chain. */
function createSesClient(mail) {
  const { SESv2Client } = require("@aws-sdk/client-sesv2");
  return new SESv2Client({ region: mail.region });
}

/**
 * @param {NonNullable<ReturnType<typeof mailConfig>>} mail
 * @param {object} [options]
 * @param {{sendMail: Function, verify?: Function, close?: Function}} [options.transport]
 *   **tests only**: replaces the nodemailer transport
 * @param {{send: Function}} [options.sesClient] **tests only**: the SESv2
 *   client the SES transport uses
 */
function createMailer(mail, { transport, sesClient } = {}) {
  let ses;
  if (!transport && mail.transport === "ses") {
    const { SendEmailCommand } = require("@aws-sdk/client-sesv2");
    ses = sesClient ?? createSesClient(mail);
    transport = nodemailer.createTransport({
      SES: { sesClient: ses, SendEmailCommand },
    });
  }
  const sender =
    transport ?? nodemailer.createTransport(transportOptions(mail));
  return {
    transport: mail.transport,
    siteUrl: mail.siteUrl,
    siteName: mail.siteName,
    /** Send `{ to, subject, text, html }` from EMAIL_FROM. */
    send: (message) => sender.sendMail({ from: mail.from, ...message }),
    /** SMTP: connect and log in (EHLO, STARTTLS, AUTH), sending nothing. */
    verify: () => (sender.verify ? sender.verify() : Promise.resolve(true)),
    close: () => sender.close?.(),
  };
}

/**
 * SES's view of this sender, without sending (--check-config): whether the
 * account may send, whether it is still in the sandbox (then it can only
 * mail verified addresses, so not players), and whether EMAIL_FROM's
 * address or domain is a verified identity.
 * @returns {Promise<{sendingEnabled: boolean, production: boolean,
 *   identity: string | null, verified: boolean}>}
 */
async function sesStatus(client, from) {
  const {
    GetAccountCommand,
    GetEmailIdentityCommand,
  } = require("@aws-sdk/client-sesv2");
  const account = await client.send(new GetAccountCommand({}));
  const address = fromAddress(from);
  let identity = null;
  let verified = false;
  for (const candidate of [address, address.split("@")[1]]) {
    try {
      const found = await client.send(
        new GetEmailIdentityCommand({ EmailIdentity: candidate }),
      );
      identity = candidate;
      verified = found.VerifiedForSendingStatus === true;
      if (verified) break;
    } catch (error) {
      if (error?.name !== "NotFoundException") throw error;
    }
  }
  return {
    sendingEnabled: account.SendingEnabled !== false,
    production: account.ProductionAccessEnabled === true,
    identity,
    verified,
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

/**
 * The verification email: plain text and simple HTML, its link as the
 * reset email's.
 */
function verifyEmail({ siteName, siteUrl, link, hours }) {
  const subject = `Confirm your email for ${siteName}`;
  const text = [
    `Confirm that this is your email address for your ${siteName} account:`,
    "",
    link,
    "",
    `The link works for ${hours} hours. Confirming lets us email you a link if you ever forget your password.`,
    "",
    `If you didn't make an account at ${siteName}, ignore this email.`,
    "",
    `-- ${siteName}, ${siteUrl}`,
    "",
  ].join("\n");
  const name = escapeHtml(siteName);
  const href = escapeHtml(link);
  const html = `<!doctype html>
<html>
<body style="font-family: sans-serif; line-height: 1.5; color: #222;">
<p>Confirm that this is your email address for your ${name} account.</p>
<p><a href="${href}" style="display: inline-block; padding: 8px 16px; background: #1f65ff; color: #fff; text-decoration: none; border-radius: 6px;">Confirm my email</a></p>
<p>Or copy this link into your browser:<br><a href="${href}">${href}</a></p>
<p>The link works for ${hours} hours. Confirming lets us email you a link if you ever forget your password.</p>
<p>If you didn't make an account at ${name}, ignore this email.</p>
<p style="color: #777;">${name}, <a href="${escapeHtml(siteUrl)}" style="color: #777;">${escapeHtml(siteUrl)}</a></p>
</body>
</html>
`;
  return { subject, text, html };
}

/**
 * The link in an email: `<SITE_URL>/#<kind>=<token>` (kind "reset" or
 * "verify"). The token is in the #fragment, which browsers never send to a
 * server or in a Referer.
 */
function emailLink(siteUrl, kind, token) {
  return `${siteUrl}/#${kind}=${token}`;
}

module.exports = {
  DEFAULT_SITE_NAME,
  EMAIL_VARS,
  SMTP_VARS,
  createMailer,
  createSesClient,
  describeMail,
  emailLink,
  mailConfig,
  resetEmail,
  sesStatus,
  transportOptions,
  verifyEmail,
};
