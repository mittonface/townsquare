const fs = require("fs");
const os = require("os");
const path = require("path");
const { createLogger } = require("./logger");
const { voiceConfig } = require("./voice");

const LETSENCRYPT_DIR = "/etc/letsencrypt/live/clocktower.live";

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

/**
 * Build createServer() options from environment variables.
 * Everything except ALLOWED_ORIGINS (required with NODE_ENV=production) has
 * a default, so an otherwise unconfigured server behaves
 * like the original clocktower.live deployment.
 */
function loadConfig(env = process.env, { readFile = fs.readFileSync } = {}) {
  const development = env.NODE_ENV === "development";
  const allowedOrigins = list(env.ALLOWED_ORIGINS);
  // fail closed: the default (validation.js) accepts any *.github.io page and
  // localhost, which must never authenticate a production cookie
  if (env.NODE_ENV === "production" && !allowedOrigins?.length) {
    throw new Error(
      "ALLOWED_ORIGINS must be set in production (e.g. https://play.example.com)",
    );
  }

  let tls;
  if (env.TLS_CERT || env.TLS_KEY) {
    if (!env.TLS_CERT || !env.TLS_KEY) {
      throw new Error("TLS_CERT and TLS_KEY must be set together");
    }
    tls = { cert: readFile(env.TLS_CERT), key: readFile(env.TLS_KEY) };
  } else if (!development) {
    tls = {
      cert: readFile(`${LETSENCRYPT_DIR}/fullchain.pem`),
      key: readFile(`${LETSENCRYPT_DIR}/privkey.pem`),
    };
  }

  return {
    port: number(env.PORT, 8001, "PORT"),
    tls,
    allowedOrigins,
    maxPayload: number(env.MAX_PAYLOAD, undefined, "MAX_PAYLOAD"),
    pingInterval: number(env.PING_INTERVAL, undefined, "PING_INTERVAL"),
    rateLimit: definedOnly({
      burst: number(env.RATE_LIMIT_BURST, undefined, "RATE_LIMIT_BURST"),
      perSecond: number(
        env.RATE_LIMIT_PER_SECOND,
        undefined,
        "RATE_LIMIT_PER_SECOND",
      ),
    }),
    sessionTtl: number(env.SESSION_TTL, undefined, "SESSION_TTL"),
    // how often empty sessions are checked, and the quiet start after a
    // restart: their defaults are for production; tests/e2e shortens them
    sessionSweepInterval: number(
      env.SESSION_SWEEP_MS,
      undefined,
      "SESSION_SWEEP_MS",
    ),
    startupGrace: number(env.STARTUP_GRACE_MS, undefined, "STARTUP_GRACE_MS"),
    storytellerGrace: number(
      env.STORYTELLER_GRACE_MS,
      undefined,
      "STORYTELLER_GRACE_MS",
    ),
    databaseUrl: env.DATABASE_URL || undefined,
    accounts: {
      // a non-Secure session cookie, only for plain-HTTP localhost requests
      insecureCookies: development,
      trustProxy: number(env.TRUST_PROXY, 0, "TRUST_PROXY"),
    },
    metrics: env.METRICS_TOKEN ? { token: env.METRICS_TOKEN } : undefined,
    // uploaded avatars (#150): AVATAR_BUCKET (S3, production), else
    // AVATAR_DIR, else a temporary directory in development; off otherwise
    avatars: avatarConfig(env, development),
    // who may host sandbox games with bots (#248)
    sandboxAccounts: sandboxConfig(env, development),
    // LIVEKIT_URL, LIVEKIT_API_KEY, LIVEKIT_API_SECRET: all or none
    voice: voiceConfig(env) ?? undefined,
    logger: createLogger({ level: env.LOG_LEVEL || "info" }),
  };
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

/** Where uploaded avatars go: an S3 bucket, a directory, or nowhere. */
function avatarConfig(env, development) {
  if (env.AVATAR_BUCKET) {
    return definedOnly({
      bucket: env.AVATAR_BUCKET,
      region: env.AVATAR_BUCKET_REGION || env.AWS_REGION || undefined,
      // a stand-in S3 (e.g. MinIO); never set in production
      endpoint: env.AVATAR_S3_ENDPOINT || undefined,
    });
  }
  if (env.AVATAR_DIR) return { dir: path.resolve(env.AVATAR_DIR) };
  if (development) {
    return { dir: path.join(os.tmpdir(), "townsquare-avatars") };
  }
  return undefined;
}

module.exports = { avatarConfig, loadConfig, sandboxConfig };
