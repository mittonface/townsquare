// Password resets (ADR 0002 section 3 and its addendum, #331).
//
// - applyPasswordReset(): what every reset does, inside the caller's
//   transaction: the operator tool (admin.js reset-password) and, when the
//   server has SMTP settings, a reset link from an email.
// - createResetTokens(): the reset-link tokens, in password_reset_tokens.
//   A token is 32 random bytes (base64url in the link); only its SHA-256 is
//   stored. It lasts RESET_TOKEN_LIFETIME, works once, and an account has at
//   most one: a new request replaces it, and any password change deletes it.
//
// Times come from the injected `now()`, never the database clock, so tests
// can step time.
const { clearAccount } = require("./throttle");
const { notifySessionsRevoked } = require("./notify");
const { hashToken, isWellFormedToken, newToken } = require("./store");

/** How long a reset link works. */
const RESET_TOKEN_LIFETIME = 30 * 60 * 1000;

/**
 * Set the account's password and sign it out everywhere, in the caller's
 * transaction (`db` is a client inside BEGIN): every auth session is
 * deleted (a running server hears of it on commit, NOTIFY, and closes their
 * sockets), its known devices are forgotten (whoever logged in with the old
 * password loses them too), its login limits and locks are cleared, and any
 * reset link stops working. Resolves to the revoked sessions' keys
 * (`sessionKey`).
 *
 * @param {import("pg").ClientBase} db
 * @param {{id: string, email: string}} account `email` normalised
 * @param {string} passwordHash
 * @param {string} reason shown to the closed sockets
 */
async function applyPasswordReset(db, { id, email }, passwordHash, reason) {
  await db.query(
    "UPDATE accounts SET password_hash = $2, updated_at = now() WHERE id = $1",
    [id, passwordHash],
  );
  const { rows } = await db.query(
    "DELETE FROM auth_sessions WHERE account_id = $1 RETURNING token_hash",
    [id],
  );
  const revoked = rows.map((r) => r.token_hash.toString("hex"));
  await notifySessionsRevoked(db, revoked, reason);
  await clearAccount(db, { email, accountId: id });
  await db.query("DELETE FROM known_devices WHERE account_id = $1", [id]);
  await db.query("DELETE FROM password_reset_tokens WHERE account_id = $1", [
    id,
  ]);
  return revoked;
}

/** Run `fn(client)` in a transaction on a client from `pool`. */
async function transaction(pool, fn) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const result = await fn(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  } finally {
    client.release();
  }
}

/**
 * @param {import("pg").Pool} pool
 * @param {() => number} [now] the clock, in ms
 * @param {number} [lifetime] ms a token works for
 */
function createResetTokens(
  pool,
  now = Date.now,
  lifetime = RESET_TOKEN_LIFETIME,
) {
  return {
    lifetime,

    /**
     * A new reset token for the account with this normalised email,
     * replacing any it had. Resolves to `{ token, account: { id, email } }`
     * (`email` as typed, to send to), or null when there is no such account.
     */
    issue(normalizedEmail) {
      return transaction(pool, async (client) => {
        // the row lock makes concurrent requests take turns, so the
        // account never ends up with two live tokens
        const { rows } = await client.query(
          `SELECT id, email FROM accounts WHERE email_normalized = $1
           FOR UPDATE`,
          [normalizedEmail],
        );
        const account = rows[0];
        if (!account) return null;
        const token = newToken();
        const t = now();
        await client.query(
          "DELETE FROM password_reset_tokens WHERE account_id = $1",
          [account.id],
        );
        await client.query(
          `INSERT INTO password_reset_tokens
             (token_hash, account_id, created_at, expires_at)
           VALUES ($1, $2, $3, $4)`,
          [hashToken(token), account.id, new Date(t), new Date(t + lifetime)],
        );
        return { token, account: { id: account.id, email: account.email } };
      });
    },

    /**
     * The account an unexpired, unused token resets, `{ id, email }` with the
     * normalised email (for the password rules), or null. Uses nothing up.
     */
    async peek(token) {
      if (!isWellFormedToken(token)) return null;
      const { rows } = await pool.query(
        `SELECT a.id, a.email_normalized FROM password_reset_tokens r
         JOIN accounts a ON a.id = r.account_id
         WHERE r.token_hash = $1 AND r.expires_at > $2`,
        [hashToken(token), new Date(now())],
      );
      const row = rows[0];
      return row ? { id: row.id, email: row.email_normalized } : null;
    },

    /**
     * Use the token up and reset the account's password with it
     * (applyPasswordReset), in one transaction: of two requests with the
     * same token, one wins. Resolves to `{ accountId, revoked }` (the
     * revoked sessions' keys), or null if
     * the token is unknown, used or expired.
     */
    redeem(token, passwordHash) {
      if (!isWellFormedToken(token)) return Promise.resolve(null);
      return transaction(pool, async (client) => {
        const { rows } = await client.query(
          `DELETE FROM password_reset_tokens r
           USING accounts a
           WHERE r.token_hash = $1 AND r.expires_at > $2
             AND a.id = r.account_id
           RETURNING a.id, a.email_normalized`,
          [hashToken(token), new Date(now())],
        );
        const row = rows[0];
        if (!row) return null;
        const revoked = await applyPasswordReset(
          client,
          { id: row.id, email: row.email_normalized },
          passwordHash,
          "Password reset",
        );
        return { accountId: row.id, revoked };
      });
    },

    /** Delete expired tokens; resolves to how many. */
    async sweep() {
      const { rowCount } = await pool.query(
        "DELETE FROM password_reset_tokens WHERE expires_at <= $1",
        [new Date(now())],
      );
      return rowCount;
    },
  };
}

module.exports = {
  RESET_TOKEN_LIFETIME,
  applyPasswordReset,
  createResetTokens,
};
