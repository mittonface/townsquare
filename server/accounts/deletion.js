// Account deletion (ADR 0002 section 7), shared by DELETE /api/me and the
// operator tool (`node server/admin.js delete-account <email>`).
//
// In one transaction, in this order:
//   1. lock the account row (a concurrent deletion waits, then finds nothing);
//   2. anonymise its history: game_participants.account_id becomes null and
//      `name` becomes "Deleted player". Characters, results and votes stay,
//      so the other players' histories still add up. Chat messages they
//      sent keep their text under "Deleted player", and their id leaves the
//      thread names (#112);
//   3. delete its auth sessions (returning their keys, so the server can close
//      their sockets) and its email's and account's login-throttle rows (its
//      known devices go with the account);
//   4. delete the account, which frees the email at once (its avatar value
//      is returned: the caller deletes an uploaded avatar's objects once
//      this has committed, #150);
//   5. NOTIFY account_deleted, so a server (also one the operator tool isn't
//      part of) removes the member from its live games. Postgres delivers it
//      only on commit. It carries the deleting server's `origin`, so that
//      server, which removes the member itself, skips its own notification
//      (#157).
//
// Live games are the server's part (server/v2.js removeAccount): it closes
// the account's sockets and applies the engine's removeMember as `system`.

/** The name history keeps for a deleted account's participant rows. */
const DELETED_NAME = "Deleted player";

const crypto = require("crypto");
const { DELETED_CHANNEL, MAX_NOTIFIED_KEYS } = require("./notify");
const { clearAccount } = require("./throttle");

/**
 * Delete an account by id or normalised email, in one transaction on
 * `client` (a pg Client or a client checked out of a pool; not a Pool, whose
 * queries could each go to a different connection).
 *
 * @param {import("pg").ClientBase} client
 * @param {{id?: string, emailNormalized?: string}} which
 * @param {{origin?: string}} [options] `origin`: the deleting server's id
 *   (notify.js), which goes in the notification
 * @returns {Promise<{id: string, email: string, sessionKeys: string[],
 *   anonymised: number, avatar: string | null} | null>} null if there is no
 *   such account. `avatar` is the stored value (server/accounts/avatars.js
 *   removeStoredAvatar deletes an upload's objects)
 */
async function deleteAccount(client, { id, emailNormalized }, { origin } = {}) {
  await client.query("BEGIN");
  try {
    const { rows } = await client.query(
      `SELECT id, email, email_normalized, avatar FROM accounts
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
    // chat history the same way: sent messages keep their text, under
    // "Deleted player"; the id leaves the thread names too (st:<id>,
    // dm:<a>:<b>). The foreign keys null sender and removed_by on delete
    await client.query(
      `UPDATE game_messages SET sender_name = $2 WHERE sender_account_id = $1`,
      [account.id, DELETED_NAME],
    );
    // by the thread_members index (migration 0006), not a scan of every
    // message ever sent (#157)
    await client.query(
      `UPDATE game_messages SET thread = replace(thread, $1, $2)
       WHERE thread_members @> ARRAY[$1]::text[]`,
      // one random stand-in per account: two deleted players' threads in a
      // game stay apart (game_messages_message_key)
      [account.id, `deleted-${crypto.randomBytes(6).toString("hex")}`],
    );
    const sessions = await client.query(
      "DELETE FROM auth_sessions WHERE account_id = $1 RETURNING token_hash",
      [account.id],
    );
    await clearAccount(client, {
      email: account.email_normalized,
      accountId: account.id,
    });
    await client.query("DELETE FROM accounts WHERE id = $1", [account.id]);
    const sessionKeys = sessions.rows.map((r) => r.token_hash.toString("hex"));
    await client.query("SELECT pg_notify($1, $2)", [
      DELETED_CHANNEL,
      JSON.stringify({
        id: account.id,
        sessionKeys: sessionKeys.slice(0, MAX_NOTIFIED_KEYS),
        ...(origin ? { origin } : {}),
      }),
    ]);
    await client.query("COMMIT");
    return {
      id: account.id,
      email: account.email,
      sessionKeys,
      anonymised: anonymised.rowCount,
      avatar: account.avatar,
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

module.exports = {
  DELETED_CHANNEL,
  DELETED_NAME,
  deleteAccount,
  storedSessionsOf,
};
