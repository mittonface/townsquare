// Account deletion (ADR 0002 section 7), shared by DELETE /api/me and the
// operator tool (`node server/admin.js delete-account <email>`).
//
// In one transaction, in this order:
//   1. lock the account row (a concurrent deletion waits, then finds nothing);
//   2. anonymise its history: game_participants.account_id becomes null and
//      `name` becomes "Deleted player". Characters, results and votes stay,
//      so the other players' histories still add up;
//   3. delete its auth sessions (returning their keys, so the server can close
//      their sockets) and its email's login-throttle row;
//   4. delete the account, which frees the email at once;
//   5. NOTIFY account_deleted, so a server (also one the operator tool isn't
//      part of) removes the member from its live games. Postgres delivers it
//      only on commit.
//
// Live games are the server's part (server/v2.js removeAccount): it closes
// the account's sockets and applies the engine's removeMember as `system`.

/** The name history keeps for a deleted account's participant rows. */
const DELETED_NAME = "Deleted player";

/** The LISTEN/NOTIFY channel for deleted accounts. */
const DELETED_CHANNEL = "account_deleted";

/**
 * NOTIFY payloads are limited to 8000 bytes: at most this many session keys
 * (64 hex characters each) go in one. The account's sockets are closed by
 * account id anyway; the keys only close an upgrade racing the deletion.
 */
const MAX_NOTIFIED_KEYS = 100;

/**
 * Delete an account by id or normalised email, in one transaction on
 * `client` (a pg Client or a client checked out of a pool; not a Pool, whose
 * queries could each go to a different connection).
 *
 * @param {import("pg").ClientBase} client
 * @param {{id?: string, emailNormalized?: string}} which
 * @returns {Promise<{id: string, email: string, sessionKeys: string[],
 *   anonymised: number} | null>} null if there is no such account
 */
async function deleteAccount(client, { id, emailNormalized }) {
  await client.query("BEGIN");
  try {
    const { rows } = await client.query(
      `SELECT id, email, email_normalized FROM accounts
       WHERE ${id ? "id = $1" : "email_normalized = $1"} FOR UPDATE`,
      [id ?? emailNormalized],
    );
    const account = rows[0];
    if (!account) {
      await client.query("ROLLBACK");
      return null;
    }
    const anonymised = await client.query(
      `UPDATE game_participants SET account_id = NULL, name = $2
       WHERE account_id = $1`,
      [account.id, DELETED_NAME],
    );
    const sessions = await client.query(
      "DELETE FROM auth_sessions WHERE account_id = $1 RETURNING token_hash",
      [account.id],
    );
    await client.query("DELETE FROM login_throttle WHERE key = $1", [
      `email:${account.email_normalized}`,
    ]);
    await client.query("DELETE FROM accounts WHERE id = $1", [account.id]);
    const sessionKeys = sessions.rows.map((r) => r.token_hash.toString("hex"));
    await client.query("SELECT pg_notify($1, $2)", [
      DELETED_CHANNEL,
      JSON.stringify({
        id: account.id,
        sessionKeys: sessionKeys.slice(0, MAX_NOTIFIED_KEYS),
      }),
    ]);
    await client.query("COMMIT");
    return {
      id: account.id,
      email: account.email,
      sessionKeys,
      anonymised: anonymised.rowCount,
    };
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

/**
 * The names of stored live sessions the account is a member of, loaded or
 * not, so the server can remove it from those too.
 */
async function storedSessionsOf(db, accountId) {
  const { rows } = await db.query(
    "SELECT name FROM live_sessions WHERE jsonb_exists(state->'members', $1)",
    [accountId],
  );
  return rows.map((r) => r.name);
}

/**
 * Hear about deletions from any process (the operator tool, another server)
 * on a dedicated connection. `onDeleted({ id, sessionKeys })` runs for each.
 * Reconnects after a lost connection. Resolves to `{ close() }`.
 *
 * @param {import("pg").Pool} pool
 * @param {(deleted: {id: string, sessionKeys: string[]}) => void} onDeleted
 * @param {object} logger
 * @param {number} [retryMs=5000]
 */
async function listenForDeletions(pool, onDeleted, logger, retryMs = 5000) {
  let client = null;
  let closed = false;
  let timer = null;

  function onNotification(message) {
    if (message.channel !== DELETED_CHANNEL) return;
    let deleted;
    try {
      deleted = JSON.parse(message.payload);
    } catch {
      return;
    }
    if (typeof deleted?.id !== "string") return;
    const sessionKeys = Array.isArray(deleted.sessionKeys)
      ? deleted.sessionKeys.filter((k) => typeof k === "string")
      : [];
    onDeleted({ id: deleted.id, sessionKeys });
  }

  function drop(error) {
    if (!client) return;
    const lost = client;
    client = null;
    lost.off("notification", onNotification);
    lost.release(error ?? true);
    if (closed) return;
    logger.warn("deletion listener lost its connection", { error });
    timer = setTimeout(() => connect().catch(() => {}), retryMs);
    timer.unref();
  }

  async function connect() {
    if (closed) return;
    let next;
    try {
      next = await pool.connect();
      next.on("notification", onNotification);
      next.on("error", (error) => client === next && drop(error));
      await next.query(`LISTEN ${DELETED_CHANNEL}`);
    } catch (error) {
      if (next) next.release(true);
      if (closed) return;
      logger.error("deletion listener could not connect", { error });
      timer = setTimeout(() => connect().catch(() => {}), retryMs);
      timer.unref();
      return;
    }
    if (closed) {
      next.release(true);
      return;
    }
    client = next;
  }

  await connect();
  return {
    close() {
      closed = true;
      clearTimeout(timer);
      if (client) {
        client.off("notification", onNotification);
        client.release(true);
        client = null;
      }
    },
  };
}

module.exports = {
  DELETED_CHANNEL,
  DELETED_NAME,
  deleteAccount,
  listenForDeletions,
  storedSessionsOf,
};
