// `node index.js --check-config` (#326): check the configuration as the
// server would start with it, and what it connects to, then exit: 0 when it
// would start and work, 1 when something must be fixed.
//
// It reports every problem at once, each with what to do about it:
//
// - settings: the same loadConfig() start uses (config.js), so it refuses
//   exactly what start refuses, and startupSummary()'s warnings;
// - the static app (STATIC_DIR): index.html, and the files it loads;
// - the database (DATABASE_URL): reachable, signed in, and its migrations
//   (pending ones are applied on start; an edited or missing one stops it);
// - voice (LIVEKIT_*): LiveKit's API reachable from here, and the key and
//   secret accepted;
// - avatars: AVATAR_DIR writable, or AVATAR_BUCKET reachable with the
//   credentials accepted (a read of a key that never exists);
// - email (#331): SMTP reachable, TLS as set and the login accepted (EHLO,
//   STARTTLS, AUTH); or SES's account able to send, out of the sandbox, and
//   EMAIL_FROM a verified identity. No mail is sent.
//
// It changes nothing: no migration is applied, nothing is written but a
// probe file in AVATAR_DIR, deleted at once, and no email is sent.
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const { Client } = require("pg");
const { RoomServiceClient } = require("livekit-server-sdk");
const { ConfigError, loadConfig, startupSummary } = require("./config");
const { migrationStatus } = require("./db/migrate");
const { createStaticSite } = require("./static");
const { createS3Storage } = require("./accounts/avatarStorage");
const { apiUrl, voiceConfig } = require("./voice");
const {
  createMailer,
  createSesClient,
  sesStatus,
} = require("./accounts/mailer");

const TIMEOUT = 5000;

/**
 * @typedef {{check: string, status: "ok" | "warn" | "error" | "skip",
 *   message: string, fix?: string}} Result
 */

/** `promise`, or a rejection after `ms`. */
function withTimeout(promise, ms, what) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(
      () =>
        reject(
          Object.assign(new Error(`${what} timed out`), { code: "TIMEOUT" }),
        ),
      ms,
    );
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

/** The innermost error code: fetch() puts the network's in `cause`. */
function codeOf(error) {
  return error?.cause?.code ?? error?.code ?? error?.errors?.[0]?.code;
}

/**
 * What went wrong, in words: the network's error inside fetch()'s, or the
 * first of an AggregateError's (localhost tried as ::1 and 127.0.0.1).
 */
function messageOf(error) {
  const inner = error?.cause ?? error?.errors?.[0] ?? error;
  return inner?.message || error?.message || codeOf(error) || String(error);
}

/** host:port/database of a postgres:// URL: never its password. */
function describeDatabase(url) {
  try {
    const u = new URL(url);
    return `${u.hostname}:${u.port || 5432}${u.pathname}`;
  } catch {
    return "DATABASE_URL";
  }
}

const NETWORK_FIXES = {
  ENOTFOUND: "the host name doesn't resolve: check its spelling and DNS",
  EAI_AGAIN: "the host name doesn't resolve (DNS not answering): check DNS",
  ECONNREFUSED: "nothing listens there: is it running, and is the port right?",
  ECONNRESET: "the connection was reset: check the port and the protocol",
  EHOSTUNREACH: "the host is unreachable: check the network and firewall",
  ETIMEDOUT: "no answer: check the host, the port and the firewall",
  TIMEOUT: "no answer in time: check the host, the port and the firewall",
};

const CERTIFICATE_CODES = new Set([
  "SELF_SIGNED_CERT_IN_CHAIN",
  "DEPTH_ZERO_SELF_SIGNED_CERT",
  "UNABLE_TO_VERIFY_LEAF_SIGNATURE",
  "UNABLE_TO_GET_ISSUER_CERT_LOCALLY",
  "CERT_HAS_EXPIRED",
  "ERR_TLS_CERT_ALTNAME_INVALID",
]);

/** Settings, as loadConfig() reads them at start. */
function checkSettings(env, readFile) {
  /** @type {Result[]} */
  const results = [];
  let config;
  try {
    config = loadConfig(env, { readFile });
  } catch (error) {
    const problems =
      error instanceof ConfigError ? error.problems : [error.message];
    for (const message of problems) {
      results.push({ check: "settings", status: "error", message });
    }
    return { config: undefined, results };
  }
  const { summary, warnings } = startupSummary(config, env);
  results.push({
    check: "settings",
    status: "ok",
    message:
      `NODE_ENV=${summary.nodeEnv || "(unset)"}, TLS=${summary.tls}, ` +
      `TRUST_PROXY=${summary.trustProxy}, ALLOWED_ORIGINS=` +
      `${summary.allowedOrigins.join(",")}; accounts ` +
      `${summary.accounts ? "on" : "off"}, voice ${summary.voice ? "on" : "off"}, ` +
      `avatars ${summary.avatars}, email ${summary.email}, ` +
      `sandbox accounts ${summary.sandboxAccounts}, ` +
      `metrics ${summary.metrics ? "on" : "off"}`,
  });
  for (const message of warnings) {
    results.push({ check: "settings", status: "warn", message });
  }
  return { config, results };
}

/**
 * The files index.html loads from the app's own origin (Vite's /assets/
 * bundles, icons, the manifest): every one must be in STATIC_DIR.
 */
function localReferences(html) {
  const refs = new Set();
  for (const [, ref] of html.matchAll(
    /\b(?:src|href)\s*=\s*["']([^"']+)["']/g,
  )) {
    if (!ref.startsWith("/") || ref.startsWith("//")) continue;
    const pathname = ref.split(/[?#]/)[0];
    if (pathname !== "/") refs.add(decodeURIComponent(pathname));
  }
  return [...refs];
}

/** STATIC_DIR: the app start would serve, and the files index.html needs. */
function checkStatic(config, env) {
  if (!env.STATIC_DIR) {
    return {
      check: "static app",
      status: "skip",
      message: "STATIC_DIR is not set: the app is served from elsewhere",
    };
  }
  // without a config, loadConfig has already said what is wrong with it
  if (!config?.staticSite) {
    return {
      check: "static app",
      status: "skip",
      message: "not checked (see the settings above)",
    };
  }
  const { dir } = config.staticSite;
  try {
    // what start does with it: read index.html, work out the headers
    createStaticSite({
      ...config.staticSite,
      allowedOrigins: config.allowedOrigins,
      voiceUrl: config.voice?.url,
    });
  } catch (error) {
    return {
      check: "static app",
      status: "error",
      message: `cannot serve ${dir}: ${error.message}`,
    };
  }
  const html = fs.readFileSync(path.join(dir, "index.html"), "utf8");
  const refs = localReferences(html);
  const missing = refs.filter((ref) => {
    const file = path.join(dir, ref);
    return !file.startsWith(dir + path.sep) || !fs.existsSync(file);
  });
  if (missing.length) {
    return {
      check: "static app",
      status: "error",
      message:
        `index.html in ${dir} loads ${missing.length} file(s) that aren't ` +
        `there: ${missing.slice(0, 5).join(", ")}` +
        (missing.length > 5 ? ", ..." : ""),
      fix:
        "STATIC_DIR must be a complete build: run npm run build and point " +
        "STATIC_DIR at the whole dist/ directory",
    };
  }
  return {
    check: "static app",
    status: "ok",
    message: `${dir}: index.html and the ${refs.length} file(s) it loads`,
  };
}

/** DATABASE_URL: reachable, signed in, migrations in order. */
async function checkDatabase(env, { timeout }) {
  const url = env.DATABASE_URL;
  if (!url) {
    return {
      check: "database",
      status: "skip",
      message: "DATABASE_URL is not set: no accounts, so no live games",
    };
  }
  const where = describeDatabase(url);
  const client = new Client({
    connectionString: url,
    connectionTimeoutMillis: timeout,
    statement_timeout: timeout,
  });
  // a connection lost while checking must not crash the process
  client.on("error", () => {});
  try {
    await withTimeout(client.connect(), timeout + 500, "connecting");
  } catch (error) {
    await client.end().catch(() => {});
    const code = codeOf(error);
    const fixes = {
      "28P01":
        "the password in DATABASE_URL is wrong. With Docker Compose, " +
        "POSTGRES_PASSWORD only takes effect when the database volume is " +
        "first created: change it in Postgres too (deploy/compose/README.md)",
      28000: "that user may not connect: check the user name in DATABASE_URL",
      "3D000":
        "that database doesn't exist: create it, or fix the name in DATABASE_URL",
      ...NETWORK_FIXES,
    };
    return {
      check: "database",
      status: "error",
      message: `cannot connect to ${where}: ${messageOf(error)}`,
      fix:
        fixes[code] ??
        "check DATABASE_URL (postgres://user:password@host:5432/database)",
    };
  }
  try {
    const { rows } = await client.query("SHOW server_version");
    const { applied, pending } = await migrationStatus(client);
    return {
      check: "database",
      status: "ok",
      message:
        `${where} (PostgreSQL ${rows[0].server_version.split(" ")[0]}): ${applied} ` +
        `migration(s) applied, ${pending.length} pending` +
        (pending.length ? " (applied when the server starts)" : ""),
    };
  } catch (error) {
    return {
      check: "database",
      status: "error",
      message: `${where}: ${error.message}`,
      fix:
        error.name === "MigrationError"
          ? "the database was migrated by a different version of the " +
            "server: run the version that matches it, or restore a backup"
          : undefined,
    };
  } finally {
    await client.end().catch(() => {});
  }
}

/** LIVEKIT_*: the API reachable, the key and secret accepted. */
async function checkVoice(env, { timeout, roomService }) {
  let voice;
  try {
    voice = voiceConfig(env);
  } catch {
    // the settings check has said why
    return {
      check: "voice",
      status: "skip",
      message: "not checked (see the settings above)",
    };
  }
  if (!voice) {
    return {
      check: "voice",
      status: "skip",
      message:
        "off: LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET are unset",
    };
  }
  const api = apiUrl(voice.url);
  const rooms =
    roomService?.(voice) ??
    new RoomServiceClient(api, voice.apiKey, voice.apiSecret);
  try {
    const list = await withTimeout(rooms.listRooms(), timeout, "LiveKit");
    return {
      check: "voice",
      status: "ok",
      message: `LiveKit at ${api} accepted the API key (${list.length} room(s) open)`,
    };
  } catch (error) {
    const code = codeOf(error);
    const status = error?.status;
    let fix;
    if (status === 401 || status === 403 || code === "unauthenticated") {
      fix =
        "LiveKit refused the API key or secret: LIVEKIT_API_KEY and " +
        "LIVEKIT_API_SECRET must be a key pair LiveKit has (its LIVEKIT_KEYS " +
        "or keys: setting)";
    } else if (CERTIFICATE_CODES.has(code)) {
      fix =
        "this server doesn't trust LiveKit's TLS certificate. With a " +
        "private certificate authority (Caddy's local_certs), give the " +
        "server its root with NODE_EXTRA_CA_CERTS";
    } else if (NETWORK_FIXES[code]) {
      fix =
        `${NETWORK_FIXES[code]}. The server calls LiveKit's API at ` +
        `LIVEKIT_URL's host over http(s); it must reach it from here, not ` +
        `only browsers`;
    } else {
      fix = "check LIVEKIT_URL: the wss:// address of your LiveKit server";
    }
    const detail = messageOf(error);
    return {
      check: "voice",
      status: "error",
      message: `LiveKit at ${api}: ${detail}`,
      fix,
    };
  }
}

/** What to do about an S3 error, by its code. */
const S3_FIXES = {
  NoSuchBucket: "create the bucket, or fix AVATAR_BUCKET",
  InvalidAccessKeyId:
    "the store doesn't know the access key: check AWS_ACCESS_KEY_ID",
  SignatureDoesNotMatch:
    "the secret doesn't match the access key: check AWS_SECRET_ACCESS_KEY " +
    "(and AVATAR_BUCKET_REGION)",
  CredentialsProviderError:
    "no credentials: set AWS_ACCESS_KEY_ID and AWS_SECRET_ACCESS_KEY (or " +
    "run with a role that can read the bucket)",
  PermanentRedirect:
    "the bucket is in another region: set AVATAR_BUCKET_REGION",
  AuthorizationHeaderMalformed:
    "the bucket is in another region: set AVATAR_BUCKET_REGION",
};

/** AVATAR_BUCKET: reachable, and the credentials accepted. */
async function checkAvatarBucket(avatars, { timeout, s3Client }) {
  const where = avatars.endpoint
    ? `${avatars.bucket} at ${avatars.endpoint}`
    : `S3 bucket ${avatars.bucket}`;
  try {
    const storage = createS3Storage({ ...avatars, client: s3Client });
    await withTimeout(storage.probe(), timeout, "S3");
    return {
      check: "avatars",
      status: "ok",
      message: `${where} answers and accepts the credentials`,
    };
  } catch (error) {
    const code = codeOf(error);
    return {
      check: "avatars",
      status: "error",
      message: `cannot read ${where}: ${error.name && error.name !== "Error" ? `${error.name}: ` : ""}${messageOf(error)}`,
      fix:
        S3_FIXES[error.name] ??
        (NETWORK_FIXES[code]
          ? `${NETWORK_FIXES[code]} (AVATAR_S3_ENDPOINT, or AWS S3 itself)`
          : "check AVATAR_BUCKET, AVATAR_S3_ENDPOINT and the credentials"),
    };
  }
}

/**
 * AVATAR_DIR: writable (a probe file, deleted at once); AVATAR_BUCKET:
 * readable.
 */
async function checkAvatars(config, options) {
  const avatars = config?.avatars;
  if (!avatars) {
    return {
      check: "avatars",
      status: "skip",
      message: config
        ? "off: neither AVATAR_DIR nor AVATAR_BUCKET is set (uploads answer 503)"
        : "not checked (see the settings above)",
    };
  }
  if (avatars.bucket) return checkAvatarBucket(avatars, options);
  const probe = path.join(
    avatars.dir,
    `.check-config-${crypto.randomBytes(6).toString("hex")}`,
  );
  try {
    fs.mkdirSync(avatars.dir, { recursive: true });
    fs.writeFileSync(probe, "");
    fs.rmSync(probe);
    return {
      check: "avatars",
      status: "ok",
      message: `${avatars.dir} is writable`,
    };
  } catch (error) {
    return {
      check: "avatars",
      status: "error",
      message: `cannot write to AVATAR_DIR ${avatars.dir}: ${error.message}`,
      fix:
        "make the directory writable by the server's user (in the Docker " +
        "image, node; mount a volume at /data/avatars)",
    };
  }
}

/** What to do about an SMTP error, by nodemailer's code. */
const SMTP_FIXES = {
  EAUTH:
    "the SMTP server refused the login: check SMTP_USER and SMTP_PASSWORD " +
    "(many providers want an app password or API key, not the account's)",
  ENOAUTH: "the SMTP server wants a login: set SMTP_USER and SMTP_PASSWORD",
  ETLS:
    "STARTTLS failed: check SMTP_TLS (tls for port 465, starttls for 587, " +
    "none only for a relay without TLS)",
  ESOCKET:
    "the connection failed: check SMTP_HOST and SMTP_PORT, and SMTP_TLS " +
    "(tls for port 465, starttls for 587)",
  ECONNECTION:
    "the connection failed: check SMTP_HOST, SMTP_PORT and the firewall " +
    "(many hosts block outgoing port 25)",
  ETIMEDOUT: "no answer: check SMTP_HOST, SMTP_PORT and the firewall",
  EDNS: "the host name doesn't resolve: check SMTP_HOST",
};

/** What to do about an SES error, by its name. */
const SES_FIXES = {
  CredentialsProviderError:
    "no AWS credentials: run with a role that may use SES (ses:GetAccount, " +
    "ses:GetEmailIdentity, ses:SendEmail), or set AWS_ACCESS_KEY_ID and " +
    "AWS_SECRET_ACCESS_KEY",
  AccessDeniedException:
    "the credentials may not use SES: allow ses:GetAccount, " +
    "ses:GetEmailIdentity and ses:SendEmail",
  UnrecognizedClientException:
    "SES doesn't know the access key: check AWS_ACCESS_KEY_ID",
  InvalidSignatureException:
    "the secret doesn't match the access key: check AWS_SECRET_ACCESS_KEY",
};

/** SMTP: connect, TLS and log in, as an email would; send nothing. */
async function checkSmtp(mail, { timeout, mailTransport }) {
  const where = `${mail.host}:${mail.port} (${mail.tls})`;
  const mailer = createMailer(mail, { transport: mailTransport?.(mail) });
  try {
    await withTimeout(mailer.verify(), timeout * 3, "SMTP");
    return {
      check: "email",
      status: "ok",
      message:
        `SMTP ${where} accepted the connection` +
        (mail.auth ? " and the login" : "") +
        `; links go to ${mail.siteUrl}`,
    };
  } catch (error) {
    const code = codeOf(error);
    let fix = SMTP_FIXES[code] ?? NETWORK_FIXES[code];
    if (CERTIFICATE_CODES.has(code)) {
      fix =
        "this server doesn't trust the SMTP server's TLS certificate: give " +
        "it the root with NODE_EXTRA_CA_CERTS";
    }
    return {
      check: "email",
      status: "error",
      message: `SMTP at ${where}: ${messageOf(error)}`,
      fix: fix ?? "check SMTP_HOST, SMTP_PORT, SMTP_TLS and the login",
    };
  } finally {
    mailer.close();
  }
}

/**
 * SES: the account may send and is out of the sandbox, and EMAIL_FROM's
 * address or domain is a verified identity; send nothing.
 */
async function checkSes(mail, { timeout, sesClient }) {
  const where = `SES in ${mail.region}`;
  let status;
  try {
    status = await withTimeout(
      sesStatus(sesClient ?? createSesClient(mail), mail.from),
      timeout * 3,
      "SES",
    );
  } catch (error) {
    const code = codeOf(error);
    return {
      check: "email",
      status: "error",
      message: `${where}: ${error.name && error.name !== "Error" ? `${error.name}: ` : ""}${messageOf(error)}`,
      fix:
        SES_FIXES[error.name] ??
        (NETWORK_FIXES[code]
          ? `${NETWORK_FIXES[code]} (SES's API in ${mail.region})`
          : "check SES_REGION and the AWS credentials"),
    };
  }
  if (!status.sendingEnabled) {
    return {
      check: "email",
      status: "error",
      message: `${where}: sending is paused for this AWS account`,
      fix: "see the SES console's account dashboard (a review or a pause)",
    };
  }
  if (!status.verified) {
    return {
      check: "email",
      status: "error",
      message: status.identity
        ? `${where}: the identity ${status.identity} isn't verified yet`
        : `${where}: neither ${mail.from} nor its domain is an SES identity`,
      fix:
        "verify the EMAIL_FROM address or its domain in SES (in " +
        `${mail.region}), with its DKIM records`,
    };
  }
  if (!status.production) {
    return {
      check: "email",
      status: "warn",
      message:
        `${where}: ${status.identity} is verified, but the account is in ` +
        "the SES sandbox, which only mails verified addresses",
      fix: "request production access in the SES console",
    };
  }
  return {
    check: "email",
    status: "ok",
    message: `${where}: ${status.identity} is verified and the account may send; links go to ${mail.siteUrl}`,
  };
}

/** The email transport (#331), SMTP or SES, checked without sending. */
async function checkMail(config, options) {
  if (!config) {
    return {
      check: "email",
      status: "skip",
      message: "not checked (see the settings above)",
    };
  }
  const mail = config.mail;
  if (!mail) {
    return {
      check: "email",
      status: "skip",
      message:
        "off: no SMTP_* or EMAIL_TRANSPORT (passwords are reset with node admin.js reset-password)",
    };
  }
  return mail.transport === "ses"
    ? checkSes(mail, options)
    : checkSmtp(mail, options);
}

/**
 * Run every check.
 * @param {Record<string, string | undefined>} env
 * @param {object} [options]
 * @param {(file: string) => Buffer | string} [options.readFile] as loadConfig's
 * @param {number} [options.timeout] ms per network check
 * @param {(voice) => {listRooms: () => Promise<unknown[]>}} [options.roomService]
 *   tests only: stands in for LiveKit's API
 * @param {{send: Function}} [options.s3Client] tests only: stands in for S3
 * @param {(mail) => {verify: Function, sendMail: Function}} [options.mailTransport]
 *   tests only: stands in for the SMTP server
 * @param {{send: Function}} [options.sesClient] tests only: stands in for SES
 * @returns {Promise<{results: Result[], errors: number, warnings: number}>}
 */
async function checkConfig(
  env = process.env,
  {
    readFile = fs.readFileSync,
    timeout = TIMEOUT,
    roomService,
    s3Client,
    mailTransport,
    sesClient,
  } = {},
) {
  const { config, results } = checkSettings(env, readFile);
  results.push(checkStatic(config, env));
  const [database, voice, avatars, mail] = await Promise.all([
    checkDatabase(env, { timeout }),
    checkVoice(env, { timeout, roomService }),
    checkAvatars(config, { timeout, s3Client }),
    checkMail(config, { timeout, mailTransport, sesClient }),
  ]);
  results.push(database, voice, avatars, mail);
  return {
    results,
    errors: results.filter((r) => r.status === "error").length,
    warnings: results.filter((r) => r.status === "warn").length,
  };
}

/** The report, one result per line (and its fix under it). */
function formatReport({ results, errors, warnings }) {
  const lines = [
    "Checking the configuration as the server would start with it:",
    "",
  ];
  const width = Math.max(...results.map((r) => r.check.length));
  for (const { check, status, message, fix } of results) {
    lines.push(
      `  ${status.toUpperCase().padEnd(5)}  ${check.padEnd(width)}  ${message}`,
    );
    if (fix)
      lines.push(`  ${" ".repeat(5)}  ${" ".repeat(width)}  fix: ${fix}`);
  }
  lines.push("");
  lines.push(
    errors
      ? `${errors} error(s), ${warnings} warning(s): the server would not start or work as configured.`
      : `No errors, ${warnings} warning(s).`,
  );
  return `${lines.join("\n")}\n`;
}

/** The --check-config command: resolves to the exit code. */
async function runCheckConfig({
  env = process.env,
  stdout = process.stdout,
  ...options
} = {}) {
  const report = await checkConfig(env, options);
  stdout.write(formatReport(report));
  return report.errors ? 1 : 0;
}

module.exports = {
  checkConfig,
  formatReport,
  localReferences,
  runCheckConfig,
};
