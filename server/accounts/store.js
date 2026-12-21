// Accounts and auth sessions in Postgres (ADR 0002 sections 1 and 4).
// Auth session tokens are 32 random bytes; only their SHA-256 is stored, so
// a database leak doesn't leak sessions.
const crypto = require("crypto");
const { avatarFromStored } = require("../../engine/avatars.ts");

const DAY = 24 * 60 * 60 * 1000;
/** Sliding expiry of an auth session. */
const SESSION_LIFETIME = 30 * DAY;
/**
 * Absolute limit: an auth session ends this long after it started, however
 * often it is used (the sliding expiry never passes it).
 */
const SESSION_MAX_AGE = 90 * DAY;
/** last_seen_at (and the expiry) are written at most this often. */
const SESSION_TOUCH_INTERVAL = 60 * 60 * 1000;
const USER_AGENT_MAX = 256;
/** A known device is forgotten after this long without a login. */
const DEVICE_LIFETIME = 365 * DAY;

/** A new cookie token: 32 random bytes, base64url (43 characters). */
function newToken() {
  return crypto.randomBytes(32).toString("base64url");
}

/** What the database stores for a token. */
function hashToken(token) {
  return crypto.createHash("sha256").update(token, "utf8").digest();
}

/**
 * The key the server uses for an auth session in memory (e.g. to close its
 * sockets on logout): the token hash in hex. Never the token itself.
 */
function sessionKey(token) {
  return hashToken(token).toString("hex");
}

const TOKEN_SHAPE = /^[A-Za-z0-9_-]{43}$/;

/** Whether `token` could be one of ours (checked before any query). */
function isWellFormedToken(token) {
  return typeof token === "string" && TOKEN_SHAPE.test(token);
}

function truncateUserAgent(userAgent) {
  if (typeof userAgent !== "string" || !userAgent) return null;
  return [...userAgent].slice(0, USER_AGENT_MAX).join("");
}

/**
 * An account's avatar (#150) as the API shows it: which kind, the built-in's
 * id, and the URLs (engine/avatars.ts); null for none.
 */
function toAvatar(stored) {
  const urls = avatarFromStored(stored);
  if (!urls) return null;
  const [kind, id] = stored.split(":", 2);
  return kind === "builtin" ? { kind, id, ...urls } : { kind, ...urls };
}

function toAccount(row) {
  return (
    row && {
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      avatar: toAvatar(row.avatar),
      pronouns: row.pronouns ?? "",
      // the address was confirmed by a link mailed to it (#331)
      verified: row.email_verified_at != null,
    }
  );
}

/**
 * @param {import("pg").Pool} pool
 * @param {() => number} [now] the clock, in ms
 */
function createAccountStore(pool, now = Date.now) {
  return {
    /**
     * Insert an account. Resolves to the account, or null if the normalised
     * email is taken.
     */
    async createAccount({ email, normalized, passwordHash, displayName }) {
      const { rows } = await pool.query(
        `INSERT INTO accounts (email, email_normalized, password_hash, display_name)
         VALUES ($1, $2, $3, $4)
         ON CONFLICT (email_normalized) DO NOTHING
         RETURNING id, email, display_name, avatar, pronouns, email_verified_at`,
        [email, normalized, passwordHash, displayName],
      );
      return toAccount(rows[0]) || null;
    },

    /** The account and its password hash, by normalised email; or null. */
    async findByEmail(normalized, db = pool) {
      const { rows } = await db.query(
        `SELECT id, email, display_name, avatar, pronouns, email_verified_at, password_hash FROM accounts
         WHERE email_normalized = $1`,
        [normalized],
      );
      const row = rows[0];
      return row
        ? { ...toAccount(row), passwordHash: row.password_hash }
        : null;
    },

    async passwordHashOf(accountId) {
      const { rows } = await pool.query(
        "SELECT password_hash FROM accounts WHERE id = $1",
        [accountId],
      );
      return rows[0]?.password_hash ?? null;
    },

    /**
     * Change the account's display name and/or pronouns (#307; "" for
     * none); a field left undefined stays as it is. Resolves to the
     * updated account and the one it replaced, or null if there is no such
     * account.
     */
    async setProfile(accountId, { displayName, pronouns }) {
      const { rows } = await pool.query(
        `UPDATE accounts a
         SET display_name = COALESCE($2, a.display_name),
             pronouns = CASE WHEN $3::text IS NULL THEN a.pronouns
                             ELSE NULLIF($3, '') END,
             updated_at = now()
         FROM (SELECT id, display_name, pronouns FROM accounts
               WHERE id = $1 FOR UPDATE) old
         WHERE a.id = old.id
         RETURNING a.id, a.email, a.display_name, a.avatar, a.pronouns, a.email_verified_at,
                   old.display_name AS previous_display_name,
                   old.pronouns AS previous_pronouns`,
        [accountId, displayName ?? null, pronouns ?? null],
      );
      const row = rows[0];
      if (!row) return null;
      return {
        account: toAccount(row),
        previous: toAccount({
          ...row,
          display_name: row.previous_display_name,
          pronouns: row.previous_pronouns,
        }),
      };
    },

    /**
     * Set the account's avatar (`builtin:<id>`, `upload:<key>` or null).
     * Resolves to the updated account and the value it replaced, or null if
     * there is no such account.
     */
    async setAvatar(accountId, avatar) {
      const { rows } = await pool.query(
        `UPDATE accounts a SET avatar = $2, updated_at = now()
         FROM (SELECT id, avatar FROM accounts WHERE id = $1 FOR UPDATE) old
         WHERE a.id = old.id
         RETURNING a.id, a.email, a.display_name, a.avatar, a.pronouns, a.email_verified_at,
                   old.avatar AS previous`,
        [accountId, avatar],
      );
      const row = rows[0];
      return row ? { account: toAccount(row), previous: row.previous } : null;
    },

    /**
     * Store a new password hash, and cancel any reset link (#331). With `keepToken` (the new token a password
     * change gives the device), every auth session of the account except
     * that one is deleted; without, all of them. Resolves to
     * the revoked sessions' keys (`sessionKey`), so their sockets can be
     * closed.
     */
    async setPassword(accountId, passwordHash, { keepToken, db = pool } = {}) {
      await db.query(
        `UPDATE accounts SET password_hash = $2, updated_at = now()
         WHERE id = $1`,
        [accountId, passwordHash],
      );
      await db.query(
        "DELETE FROM email_tokens WHERE account_id = $1 AND purpose = 'reset'",
        [accountId],
      );
      const { rows } = await db.query(
        `DELETE FROM auth_sessions
         WHERE account_id = $1 AND ($2::bytea IS NULL OR token_hash <> $2)
         RETURNING token_hash`,
        [accountId, keepToken ? hashToken(keepToken) : null],
      );
      return rows.map((row) => row.token_hash.toString("hex"));
    },

    /** Replace a hash with outdated parameters, if it is still the same. */
    async rehash(accountId, oldHash, newHash) {
      await pool.query(
        `UPDATE accounts SET password_hash = $3
         WHERE id = $1 AND password_hash = $2`,
        [accountId, oldHash, newHash],
      );
    },

    /** Start an auth session; resolves to its cookie token. */
    async createSession(accountId, userAgent) {
      const token = newToken();
      const t = now();
      await pool.query(
        `INSERT INTO auth_sessions
           (token_hash, account_id, created_at, last_seen_at, expires_at, user_agent)
         VALUES ($1, $2, $3, $3, $4, $5)`,
        [
          hashToken(token),
          accountId,
          new Date(t),
          new Date(t + SESSION_LIFETIME),
          truncateUserAgent(userAgent),
        ],
      );
      return token;
    },

    /**
     * The account an unexpired token belongs to, or null. Once an hour it
     * also moves last_seen_at and the expiry (sliding, but never past
     * SESSION_MAX_AGE after the session started), and says `renewed` and
     * the new `expiresAt` so the cookie can be sent again.
     */
    async authenticate(token) {
      if (!isWellFormedToken(token)) return null;
      const t = now();
      const { rows } = await pool.query(
        `SELECT a.id, a.email, a.display_name, a.avatar, a.pronouns, a.email_verified_at, s.last_seen_at,
                s.created_at
         FROM auth_sessions s JOIN accounts a ON a.id = s.account_id
         WHERE s.token_hash = $1 AND s.expires_at > $2 AND s.created_at > $3`,
        [hashToken(token), new Date(t), new Date(t - SESSION_MAX_AGE)],
      );
      const row = rows[0];
      if (!row) return null;
      let renewed = false;
      let expiresAt;
      if (t - row.last_seen_at.getTime() >= SESSION_TOUCH_INTERVAL) {
        expiresAt = Math.min(
          t + SESSION_LIFETIME,
          row.created_at.getTime() + SESSION_MAX_AGE,
        );
        await pool.query(
          `UPDATE auth_sessions SET last_seen_at = $2, expires_at = $3
           WHERE token_hash = $1`,
          [hashToken(token), new Date(t), new Date(expiresAt)],
        );
        renewed = true;
      }
      return { account: toAccount(row), renewed, expiresAt };
    },

    /**
     * Which of these auth sessions (`sessionKey` values) are still live:
     * not deleted and not expired. One query, for the server's periodic
     * check of its open sockets. Resolves to a Set of keys.
     */
    async liveSessionKeys(keys) {
      const hashes = keys
        .filter((k) => /^[0-9a-f]{64}$/.test(k))
        .map((k) => Buffer.from(k, "hex"));
      if (hashes.length === 0) return new Set();
      const { rows } = await pool.query(
        `SELECT token_hash FROM auth_sessions
         WHERE token_hash = ANY($1) AND expires_at > $2 AND created_at > $3`,
        [hashes, new Date(now()), new Date(now() - SESSION_MAX_AGE)],
      );
      return new Set(rows.map((r) => r.token_hash.toString("hex")));
    },

    /** Delete one auth session (logout). */
    async deleteSession(token) {
      if (!isWellFormedToken(token)) return;
      await pool.query("DELETE FROM auth_sessions WHERE token_hash = $1", [
        hashToken(token),
      ]);
    },

    /**
     * Remember a browser that logged in to the account (a known device);
     * resolves to its cookie token. Only the token's SHA-256 is stored.
     */
    async createDevice(accountId) {
      const token = newToken();
      const t = new Date(now());
      await pool.query(
        `INSERT INTO known_devices (token_hash, account_id, created_at, last_used_at)
         VALUES ($1, $2, $3, $3)`,
        [hashToken(token), accountId, t],
      );
      return token;
    },

    /**
     * Whether `token` is a known device of the account with this normalised
     * email (false for an unknown email, or another account's device).
     */
    async isKnownDevice(token, normalizedEmail) {
      if (!isWellFormedToken(token)) return false;
      const { rows } = await pool.query(
        `SELECT 1 FROM known_devices d JOIN accounts a ON a.id = d.account_id
         WHERE d.token_hash = $1 AND a.email_normalized = $2
           AND d.last_used_at > $3`,
        [hashToken(token), normalizedEmail, new Date(now() - DEVICE_LIFETIME)],
      );
      return rows.length > 0;
    },

    /** A known device logged in again: its year starts over. */
    async touchDevice(token) {
      await pool.query(
        "UPDATE known_devices SET last_used_at = $2 WHERE token_hash = $1",
        [hashToken(token), new Date(now())],
      );
    },

    /** Forget devices unused for a year; resolves to how many. */
    async deleteStaleDevices() {
      const { rowCount } = await pool.query(
        "DELETE FROM known_devices WHERE last_used_at <= $1",
        [new Date(now() - DEVICE_LIFETIME)],
      );
      return rowCount;
    },

    /** Delete expired auth sessions (either limit); resolves to how many. */
    async deleteExpiredSessions() {
      const { rowCount } = await pool.query(
        "DELETE FROM auth_sessions WHERE expires_at <= $1 OR created_at <= $2",
        [new Date(now()), new Date(now() - SESSION_MAX_AGE)],
      );
      return rowCount;
    },
  };
}

module.exports = {
  DEVICE_LIFETIME,
  SESSION_LIFETIME,
  SESSION_MAX_AGE,
  SESSION_TOUCH_INTERVAL,
  createAccountStore,
  hashToken,
  isWellFormedToken,
  sessionKey,
  newToken,
  toAvatar,
};
