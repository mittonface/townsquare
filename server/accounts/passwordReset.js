// Password resets and email verification (ADR 0002 section 3 and its
// addendum, #331).
//
// - applyPasswordReset(): what every reset does, inside the caller's
//   transaction: the operator tool (admin.js reset-password) and, when the
//   server sends email, a reset link.
// - createEmailTokens(): the tokens in emailed links, in email_tokens. A
//   token is 32 random bytes (base64url in the link); only its SHA-256 is
//   stored. It works once, until it expires (a reset RESET_TOKEN_LIFETIME,
//   a verification VERIFY_TOKEN_LIFETIME), and only for the address it was
//   mailed to. An account has at most one of each purpose: a new one
//   replaces it, and any password change deletes the reset one.
//
// Times come from the injected `now()`, never the database clock, so tests
// can step time.
const { clearAccount } = require("./throttle");
const { notifySessionsRevoked } = require("./notify");
const { hashToken, isWellFormedToken, newToken } = require("./store");

/** How long a reset link works. */
const RESET_TOKEN_LIFETIME = 30 * 60 * 1000;
/** How long a verification link works. */
const VERIFY_TOKEN_LIFETIME = 48 * 60 * 60 * 1000;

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
  await db.query(
    "DELETE FROM email_tokens WHERE account_id = $1 AND purpose = 'reset'",
    [id],
  );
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
 * @param {{reset?: number, verify?: number}} [lifetimes] ms each kind works
 */
function createEmailTokens(pool, now = Date.now, lifetimes = {}) {
  const lifetime = {
    reset: lifetimes.reset ?? RESET_TOKEN_LIFETIME,
    verify: lifetimes.verify ?? VERIFY_TOKEN_LIFETIME,
  };

  /** Replace the account's token of `purpose` with a new one; its value. */
  async function replace(client, account, purpose) {
    const token = newToken();
    const t = now();
    await client.query(
      "DELETE FROM email_tokens WHERE account_id = $1 AND purpose = $2",
      [account.id, purpose],
    );
    await client.query(
      `INSERT INTO email_tokens
         (token_hash, account_id, purpose, email_normalized, created_at, expires_at)
       VALUES ($1, $2, $3, $4, $5, $6)`,
      [
        hashToken(token),
        account.id,
        purpose,
        account.email_normalized,
        new Date(t),
        new Date(t + lifetime[purpose]),
      ],
    );
    return token;
  }

  /**
   * Use up an unexpired token of `purpose` whose account still has the
   * address it was mailed to, in `client`'s transaction. Resolves to the
   * account `{ id, email }` (normalised), or null.
   */
  async function consume(client, token, purpose) {
    const { rows } = await client.query(
      `DELETE FROM email_tokens t
       USING accounts a
       WHERE t.token_hash = $1 AND t.purpose = $2 AND t.expires_at > $3
         AND a.id = t.account_id AND a.email_normalized = t.email_normalized
       RETURNING a.id, a.email_normalized`,
      [hashToken(token), purpose, new Date(now())],
    );
    const row = rows[0];
    return row ? { id: row.id, email: row.email_normalized } : null;
  }

  return {
    lifetime,

    /**
     * A new reset token for the account with this normalised email,
     * replacing any it had, but only if its address is verified: reset
     * links go only to addresses known to be the owner's. Resolves to
     * `{ token, account: { id, email } }` (`email` as typed, to send to),
     * or `{ skipped: "unknown" | "unverified" }`.
     */
    issueReset(normalizedEmail) {
      return transaction(pool, async (client) => {
        // the row lock makes concurrent requests take turns, so the
        // account never ends up with two live tokens
        const { rows } = await client.query(
          `SELECT id, email, email_normalized, email_verified_at FROM accounts
           WHERE email_normalized = $1 FOR UPDATE`,
          [normalizedEmail],
        );
        const account = rows[0];
        if (!account) return { skipped: "unknown" };
        if (!account.email_verified_at) return { skipped: "unverified" };
        const token = await replace(client, account, "reset");
        return { token, account: { id: account.id, email: account.email } };
      });
    },

    /**
     * A new verification token for the account, replacing any it had.
     * Resolves to `{ token, account: { id, email } }`, or null if there is
     * no such account or its address is verified already.
     */
    issueVerify(accountId) {
      return transaction(pool, async (client) => {
        const { rows } = await client.query(
          `SELECT id, email, email_normalized, email_verified_at FROM accounts
           WHERE id = $1 FOR UPDATE`,
          [accountId],
        );
        const account = rows[0];
        if (!account || account.email_verified_at) return null;
        const token = await replace(client, account, "verify");
        return { token, account: { id: account.id, email: account.email } };
      });
    },

    /**
     * The account an unexpired, unused reset token resets, `{ id, email }`
     * with the normalised email (for the password rules), or null. Uses
     * nothing up.
     */
    async peekReset(token) {
      if (!isWellFormedToken(token)) return null;
      const { rows } = await pool.query(
        `SELECT a.id, a.email_normalized FROM email_tokens t
         JOIN accounts a ON a.id = t.account_id
           AND a.email_normalized = t.email_normalized
         WHERE t.token_hash = $1 AND t.purpose = 'reset' AND t.expires_at > $2`,
        [hashToken(token), new Date(now())],
      );
      const row = rows[0];
      return row ? { id: row.id, email: row.email_normalized } : null;
    },

    /**
     * Use the reset token up and reset the account's password with it
     * (applyPasswordReset), in one transaction: of two requests with the
     * same token, one wins. Resolves to `{ accountId, revoked }` (the
     * revoked sessions' keys), or null if the token is unknown, used or
     * expired.
     */
    redeemReset(token, passwordHash) {
      if (!isWellFormedToken(token)) return Promise.resolve(null);
      return transaction(pool, async (client) => {
        const account = await consume(client, token, "reset");
        if (!account) return null;
        const revoked = await applyPasswordReset(
          client,
          account,
          passwordHash,
          "Password reset",
        );
        return { accountId: account.id, revoked };
      });
    },

    /**
     * Use the verification token up and mark the account's address
     * verified. Resolves to the account id, or null if the token is
     * unknown, used, expired or for an address the account no longer has.
     */
    redeemVerify(token) {
      if (!isWellFormedToken(token)) return Promise.resolve(null);
      return transaction(pool, async (client) => {
        const account = await consume(client, token, "verify");
        if (!account) return null;
        await client.query(
          `UPDATE accounts SET email_verified_at = $2
           WHERE id = $1 AND email_verified_at IS NULL`,
          [account.id, new Date(now())],
        );
        return account.id;
      });
    },

    /** Delete expired tokens; resolves to how many. */
    async sweep() {
      const { rowCount } = await pool.query(
        "DELETE FROM email_tokens WHERE expires_at <= $1",
        [new Date(now())],
      );
      return rowCount;
    },
  };
}

module.exports = {
  RESET_TOKEN_LIFETIME,
  VERIFY_TOKEN_LIFETIME,
  applyPasswordReset,
  createEmailTokens,
};
