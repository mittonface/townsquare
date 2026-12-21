const fs = require("fs");
const os = require("os");
const path = require("path");
const { createLogger } = require("./logger");
const { voiceConfig } = require("./voice");
const { mailConfig } = require("./accounts/mailer");
const { DEFAULT_ALLOWED_ORIGINS } = require("./validation");

function number(value, fallback, name) {
  if (value === undefined || value === "") return fallback;
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`${name} must be a non-negative number, got "${value}"`);
  }
  return n;
}

function list(value) {
  if (value === undefined || value === "") return undefined;
  return value
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

function definedOnly(object) {
  return Object.fromEntries(
    Object.entries(object).filter(([, v]) => v !== undefined),
  );
}

/** What a server not told how to serve TLS says when it refuses to start. */
const TLS_HELP =
  "Set TLS=off to serve plain HTTP behind a TLS-terminating proxy " +
  "(Caddy, nginx, a load balancer, a PaaS), with TRUST_PROXY set to the " +
  "number of proxies in front so per-IP limits see each client; or TLS=on " +
  "with TLS_CERT and TLS_KEY (certificate and private key files). Plain " +
  "HTTP with no TLS proxy in front is only for NODE_ENV=development on " +
  "localhost";

function readTlsFile(readFile, name, file) {
  try {
    return readFile(file);
  } catch (error) {
    throw new Error(`${name}: cannot read "${file}" (${error.message})`, {
      cause: error,
    });
  }
}

/**
 * The TLS mode (#320): TLS=on serves https/wss with TLS_CERT and TLS_KEY;
 * TLS=off serves plain HTTP for a TLS-terminating proxy in front, with every
 * production rule still on (Secure cookies, ALLOWED_ORIGINS). Unset, it is
 * "on" when TLS_CERT/TLS_KEY are set, "off" in development, and an error
 * otherwise. (The Docker image's entrypoint sets TLS=on with a throwaway
 * certificate for production's ALB -> task hop, server/Dockerfile.)
 * @returns {{mode: "on" | "off", tls?: {cert, key}}}
 */
function tlsConfig(env, development, readFile) {
  const mode = env.TLS ?? "";
  if (mode !== "" && mode !== "on" && mode !== "off") {
    throw new Error(`TLS must be "on" or "off", got "${env.TLS}"`);
  }
  const files = !!(env.TLS_CERT || env.TLS_KEY);
  if (mode === "off") {
    if (files) {
      throw new Error(
        "TLS=off serves plain HTTP: unset TLS_CERT and TLS_KEY, or set TLS=on",
      );
    }
    return { mode: "off" };
  }
  if (files) {
    if (!env.TLS_CERT || !env.TLS_KEY) {
      throw new Error("TLS_CERT and TLS_KEY must be set together");
    }
    return {
      mode: "on",
      tls: {
        cert: readTlsFile(readFile, "TLS_CERT", env.TLS_CERT),
        key: readTlsFile(readFile, "TLS_KEY", env.TLS_KEY),
      },
    };
  }
  if (mode === "on") {
    throw new Error(`TLS=on needs TLS_CERT and TLS_KEY. ${TLS_HELP}`);
  }
  if (development) return { mode: "off" };
  throw new Error(`No TLS mode configured. ${TLS_HELP}`);
}

/**
 * STATIC_DIR (#323): the built app (dist/) this server serves itself, for
 * self-hosting on one origin. Unset in production, where CloudFront serves
 * the app.
 */
function staticConfig(env, https) {
  if (!env.STATIC_DIR) return undefined;
  const dir = path.resolve(env.STATIC_DIR);
  if (!fs.existsSync(path.join(dir, "index.html"))) {
    throw new Error(
      `STATIC_DIR must be the built app (npm run build makes dist/), but "${dir}" has no index.html`,
    );
  }
  return { dir, https };
}

/**
 * Settings the server can't start with. `problems` lists every one, so a
 * host fixes them all in one go rather than one per restart (#326).
 */
class ConfigError extends Error {
  /** @param {string[]} problems */
  constructor(problems) {
    super(
      problems.length === 1
        ? problems[0]
        : `${problems.length} configuration problems: ${problems.join("; ")}`,
    );
    this.name = "ConfigError";
    this.problems = problems;
  }
}

/**
 * Build createServer() options from environment variables.
 * Outside NODE_ENV=development a TLS mode is required (TLS=on with
 * TLS_CERT/TLS_KEY, or TLS=off behind a TLS proxy), and with
 * NODE_ENV=production ALLOWED_ORIGINS too; everything else has a default.
 * Every setting is checked before it throws: a ConfigError lists every
 * problem. `node index.js --check-config` (checkConfig.js) runs this same
 * function, so it reports exactly what start would refuse.
 */
function loadConfig(env = process.env, { readFile = fs.readFileSync } = {}) {
  const problems = [];
  /** fn(), or `fallback` with its error noted as a problem */
  const check = (fn, fallback = undefined) => {
    try {
      return fn();
    } catch (error) {
      problems.push(...(error.problems ?? [error.message]));
      return fallback;
    }
  };
  const num = (name, fallback = undefined) =>
    check(() => number(env[name], fallback, name), fallback);

  const development = env.NODE_ENV === "development";
  const allowedOrigins = list(env.ALLOWED_ORIGINS);
  // fail closed: the default (validation.js) accepts localhost pages, which
  // must never authenticate a production cookie
  if (env.NODE_ENV === "production" && !allowedOrigins?.length) {
    problems.push(
      "ALLOWED_ORIGINS must be set in production (e.g. https://play.example.com)",
    );
  }

  const { mode: tlsMode, tls } = check(
    () => tlsConfig(env, development, readFile),
    {},
  );
  // browsers reach the app over HTTPS: served here, or by the TLS proxy
  // that TLS=off outside development stands behind
  const https = !!tls || !development;

  const config = {
    port: num("PORT", 8001),
    tls,
    tlsMode,
    allowedOrigins,
    staticSite: check(() => staticConfig(env, https)),
    maxPayload: num("MAX_PAYLOAD"),
    pingInterval: num("PING_INTERVAL"),
    rateLimit: definedOnly({
      burst: num("RATE_LIMIT_BURST"),
      perSecond: num("RATE_LIMIT_PER_SECOND"),
    }),
    sessionTtl: num("SESSION_TTL"),
    // how often empty sessions are checked, and the quiet start after a
    // restart: their defaults are for production; tests/e2e shortens them
    sessionSweepInterval: num("SESSION_SWEEP_MS"),
    startupGrace: num("STARTUP_GRACE_MS"),
    storytellerGrace: num("STORYTELLER_GRACE_MS"),
    databaseUrl: env.DATABASE_URL || undefined,
    accounts: {
      // a non-Secure session cookie, only for plain-HTTP localhost requests
      // in development. TLS=off elsewhere keeps Secure (__Host-) cookies:
      // the browser talks HTTPS to the proxy in front
      insecureCookies: development,
      trustProxy: num("TRUST_PROXY", 0),
    },
    metrics: env.METRICS_TOKEN ? { token: env.METRICS_TOKEN } : undefined,
    // uploaded avatars (#150): AVATAR_BUCKET (S3, production), else
    // AVATAR_DIR, else a temporary directory in development; off otherwise
    avatars: check(() => avatarConfig(env, development)),
    // who may host sandbox games with bots (#248)
    sandboxAccounts: check(() => sandboxConfig(env, development)),
    // LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET: all or none
    voice: check(() => voiceConfig(env)) ?? undefined,
    // password-reset emails (#331): SMTP_* with SITE_URL; off when unset
    mail: check(() => mailConfig(env, development)),
    logger: createLogger({ level: env.LOG_LEVEL || "info" }),
  };
  if (problems.length) throw new ConfigError(problems);
  return config;
}

/**
 * The accounts that may host sandbox games with bots (#248):
 * SANDBOX_ACCOUNTS, account ids separated by commas or spaces. Unset, it is
 * everyone in development ("*") and nobody otherwise; "none" is nobody.
 * "*" is refused in production: the allow-list there names accounts.
 */
function sandboxConfig(env, development) {
  const value = env.SANDBOX_ACCOUNTS;
  if (value === undefined) return development ? "*" : undefined;
  // what infra/site/sandbox.tf stores for an empty list
  if (value.trim() === "none") return undefined;
  if (value.trim() === "*" && env.NODE_ENV === "production") {
    throw new Error("SANDBOX_ACCOUNTS=* is for development only");
  }
  return value.trim() === "*" ? "*" : value;
}

/**
 * Where uploaded avatars go: an S3 bucket, a directory, or nowhere. With
 * AVATAR_S3_ENDPOINT, the bucket is on an S3-compatible store (MinIO, R2,
 * ...; #391), addressed path-style unless AVATAR_S3_FORCE_PATH_STYLE=false;
 * never set in production, which uses AWS S3 itself.
 */
function avatarConfig(env, development) {
  if (env.AVATAR_BUCKET) {
    const endpoint = env.AVATAR_S3_ENDPOINT || undefined;
    if (endpoint) {
      let url;
      try {
        url = new URL(endpoint);
      } catch {
        url = null;
      }
      if (!url || !["http:", "https:"].includes(url.protocol)) {
        throw new Error(
          `AVATAR_S3_ENDPOINT must be an http(s) URL, e.g. https://<account>.r2.cloudflarestorage.com (got ${JSON.stringify(endpoint)})`,
        );
      }
    }
    const pathStyle = env.AVATAR_S3_FORCE_PATH_STYLE;
    if (pathStyle !== undefined && !["true", "false"].includes(pathStyle)) {
      throw new Error("AVATAR_S3_FORCE_PATH_STYLE must be true or false");
    }
    return definedOnly({
      bucket: env.AVATAR_BUCKET,
      region:
        env.AVATAR_BUCKET_REGION ||
        env.AWS_REGION ||
        // the SDK needs a region; S3-compatible stores accept this one
        (endpoint ? "us-east-1" : undefined),
      endpoint,
      forcePathStyle: endpoint ? pathStyle !== "false" : undefined,
    });
  }
  if (env.AVATAR_DIR) return { dir: path.resolve(env.AVATAR_DIR) };
  if (development) {
    return { dir: path.join(os.tmpdir(), "townsquare-avatars") };
  }
  return undefined;
}

/**
 * Who may host sandbox games, for the summary: "*" (everyone) or how many
 * account ids SANDBOX_ACCOUNTS names (server/hub/sandbox.js reads it the
 * same way).
 */
function sandboxCount(value) {
  if (value === "*") return "*";
  if (typeof value !== "string") return 0;
  return new Set(value.split(/[\s,]+/).filter(Boolean)).size;
}

/**
 * How the server is set up, for the log line at start (#320, #323, #326):
 * the mode and which optional features are on, never a secret. `warnings`
 * are settings that are likely mistakes.
 */
function startupSummary(config, env = process.env) {
  const development = env.NODE_ENV === "development";
  const summary = {
    nodeEnv: env.NODE_ENV || "",
    port: config.port,
    tls: config.tlsMode,
    secureCookies: !config.accounts.insecureCookies,
    trustProxy: config.accounts.trustProxy,
    allowedOrigins: config.allowedOrigins ?? DEFAULT_ALLOWED_ORIGINS,
    staticDir: config.staticSite?.dir ?? null,
    accounts: !!config.databaseUrl,
    voice: !!config.voice,
    // never the SMTP user or password
    resetEmails: config.mail
      ? `${config.mail.host}:${config.mail.port} (${config.mail.tls})`
      : "off",
    avatars: config.avatars?.bucket
      ? "s3"
      : config.avatars?.dir
        ? "dir"
        : "off",
    sandboxAccounts: sandboxCount(config.sandboxAccounts),
    metrics: !!config.metrics,
  };
  const warnings = [];
  if (env.NODE_ENV === "production" && !config.databaseUrl) {
    warnings.push(
      "DATABASE_URL is not set: no accounts, so no live games (every /v2 " +
        "connection and /api request answers 503). Set DATABASE_URL to a " +
        "Postgres connection string, e.g. postgres://user:pass@host:5432/db",
    );
  }
  if (config.tlsMode === "off" && !development && !config.accounts.trustProxy) {
    warnings.push(
      "TLS=off with TRUST_PROXY=0: behind a proxy every client shares one " +
        "per-IP limit. Set TRUST_PROXY to the number of proxies in front " +
        "(1 for a single Caddy or nginx). Plain HTTP with no TLS proxy in " +
        "front is unsupported outside development",
    );
  }
  if (config.mail && !config.databaseUrl) {
    warnings.push(
      "SMTP_* is set but DATABASE_URL isn't: with no accounts there are no " +
        "passwords to reset, so no email is sent",
    );
  }
  if (config.mail?.tls === "none" && config.mail.auth) {
    warnings.push(
      "SMTP_TLS=none with SMTP_USER: the SMTP password crosses the network " +
        "in plain text. Use SMTP_TLS=starttls or tls unless the relay is on " +
        "this host or a private network",
    );
  }
  return { summary, warnings };
}

module.exports = {
  ConfigError,
  avatarConfig,
  loadConfig,
  sandboxConfig,
  startupSummary,
};
