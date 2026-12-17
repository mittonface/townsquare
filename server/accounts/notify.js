// Account events that reach live games across processes, over Postgres
// LISTEN/NOTIFY (ADR 0002 sections 3 and 7). The operator tool
// (server/admin.js) runs in another process, and with several server tasks
// a request may be served by another one, so changes that must close sockets
// are announced in the database and every server LISTENs:
//
// - `account_deleted` `{ id, sessionKeys, origin? }`: an account was deleted
//   (deletion.js); the server closes its sockets (4006) and removes its
//   member from its live games. `origin` is the id of the server that
//   deleted it through the API, which has done that already and so skips
//   its own notification (#157); the operator tool sends none.
// - `sessions_revoked` `{ sessionKeys, reason }`: these auth sessions were
//   deleted (the operator's password reset); the server closes their
//   sockets (4002).
//
// Postgres delivers a NOTIFY only when its transaction commits. Sessions that
// end without one (expiry, or a lost notification while a listener
// reconnects) are caught by the server's periodic check of its sockets' auth
// sessions (server.js).

/** The channel for deleted accounts. */
const DELETED_CHANNEL = "account_deleted";
/** The channel for revoked auth sessions. */
const REVOKED_CHANNEL = "sessions_revoked";

/**
 * NOTIFY payloads are limited to 8000 bytes: at most this many session keys
 * (64 hex characters each) go in one.
 */
const MAX_NOTIFIED_KEYS = 100;

const isKey = (k) => typeof k === "string" && /^[0-9a-f]{64}$/.test(k);

/**
 * Announce revoked auth sessions (their `sessionKey`s) on `db`, in as many
 * notifications as it takes. Inside a transaction, they are sent on commit.
 */
async function notifySessionsRevoked(db, sessionKeys, reason) {
  for (let i = 0; i < sessionKeys.length; i += MAX_NOTIFIED_KEYS) {
    await db.query("SELECT pg_notify($1, $2)", [
      REVOKED_CHANNEL,
      JSON.stringify({
        sessionKeys: sessionKeys.slice(i, i + MAX_NOTIFIED_KEYS),
        reason,
      }),
    ]);
  }
}

/**
 * Hear about account events from any process on a dedicated connection:
 * `onDeleted({ id, sessionKeys })` and `onRevoked(sessionKeys, reason)`.
 * `origin` is this server's id: deletions it announced itself are skipped.
 * Reconnects after a lost connection. Resolves to `{ close() }`.
 *
 * @param {import("pg").Pool} pool
 * @param {{onDeleted: Function, onRevoked: Function, origin?: string}} handlers
 * @param {object} logger
 * @param {number} [retryMs=5000]
 */
async function listenForAccountEvents(
  pool,
  { onDeleted, onRevoked, origin },
  logger,
  retryMs = 5000,
) {
  let client = null;
  let closed = false;
  let timer = null;

  function onNotification(message) {
    let payload;
    try {
      payload = JSON.parse(message.payload);
    } catch {
      return;
    }
    const sessionKeys = Array.isArray(payload?.sessionKeys)
      ? payload.sessionKeys.filter(isKey)
      : [];
    if (message.channel === DELETED_CHANNEL) {
      if (typeof payload?.id !== "string") return;
      // ours: the API request that deleted it has removed it already
      if (origin && payload.origin === origin) return;
      onDeleted({ id: payload.id, sessionKeys });
    } else if (message.channel === REVOKED_CHANNEL) {
      const reason =
        typeof payload?.reason === "string"
          ? payload.reason.slice(0, 100)
          : "Signed out";
      if (sessionKeys.length) onRevoked(sessionKeys, reason);
    }
  }

  function drop(error) {
    if (!client) return;
    const lost = client;
    client = null;
    lost.off("notification", onNotification);
    lost.release(error ?? true);
    if (closed) return;
    logger.warn("account event listener lost its connection", { error });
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
      await next.query(`LISTEN ${REVOKED_CHANNEL}`);
    } catch (error) {
      if (next) next.release(true);
      if (closed) return;
      logger.error("account event listener could not connect", { error });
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
  MAX_NOTIFIED_KEYS,
  REVOKED_CHANNEL,
  listenForAccountEvents,
  notifySessionsRevoked,
};
