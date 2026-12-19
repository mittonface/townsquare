// The hub's open sockets: who they are (account, auth session, game
// session), the indexes that find them, the per-account cap, revocation
// on sign-out, and sending to them, terminating any that fell too far
// behind (#158).
const WebSocket = require("ws");
const { CLOSE_CODES, ERROR_CODES } = require("../../engine/protocol.ts");
const { memberAvatar, memberPronouns } = require("./accounts");

/** How long a revoked auth session's key is remembered (see revoke). */
const REVOKED_MEMORY = 60 * 1000;

/**
 * @param {object} options
 * @param {object} options.logger
 * @param {object} options.count
 * @param {() => number} options.now
 * @param {number} options.maxBacklog bytes waiting on a socket past which
 *   it is terminated
 * @param {number} options.socketsPerAccount sockets one account may have
 *   open; more are refused
 */
function createSockets({ logger, count, now, maxBacklog, socketsPerAccount }) {
  /** session id -> its open sockets, joined or not */
  const bySession = new Map();
  /** account id -> its open sockets, joined or not, in any session */
  const byAccount = new Map();
  /** auth session key -> its open sockets */
  const byAuthSession = new Map();
  /**
   * auth session key -> when it was revoked. An upgrade authenticated just
   * before a logout can connect just after it; this closes it anyway.
   */
  const revoked = new Map();

  function index(map, key, ws) {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(ws);
  }

  function unindex(map, key, ws) {
    const set = map.get(key);
    if (!set) return;
    set.delete(ws);
    if (!set.size) map.delete(key);
  }

  function send(ws, message) {
    if (!writable(ws)) return;
    const text = JSON.stringify(message);
    ws.send(text);
    count.outgoing();
    count.sentBytes?.(message.t, text);
  }

  /**
   * Is `ws` open and keeping up? One with over `maxBacklog` bytes waiting
   * (a client that stopped reading) is terminated, not buffered for (#158).
   */
  function writable(ws) {
    if (ws.readyState !== WebSocket.OPEN) return false;
    if (ws.bufferedAmount > maxBacklog) {
      count.terminatedBacklog?.();
      logger.warn("socket too far behind: terminated", {
        session: ws.session,
        buffered: ws.bufferedAmount,
      });
      ws.terminate();
      return false;
    }
    return true;
  }

  /** Send an error; fatal ones (with a close code) then close the socket. */
  function fail(ws, code, message, closeCode) {
    send(ws, { t: "error", code, message });
    if (closeCode) ws.close(closeCode, message);
  }

  return {
    send,
    writable,
    fail,

    /**
     * Take a socket for session `sessionId`, authenticated as `auth`, into
     * the indexes; false (and closed as rate limited, which the client
     * retries after a wait) once its account has as many as it may (#158).
     */
    admit(ws, sessionId, auth) {
      if ((byAccount.get(auth.account.id)?.size ?? 0) >= socketsPerAccount) {
        ws.refused = true;
        count.refusedSockets?.();
        logger.warn("too many sockets for one account", {
          session: sessionId,
        });
        ws.close(CLOSE_CODES.RATE_LIMITED, "Too many connections");
        return false;
      }
      ws.session = sessionId;
      ws.account = {
        id: auth.account.id,
        displayName: auth.account.displayName,
        avatar: memberAvatar(auth.account.avatar),
        pronouns: memberPronouns(auth.account.pronouns),
      };
      ws.sessionKey = auth.sessionKey;
      index(byAccount, ws.account.id, ws);
      index(bySession, sessionId, ws);
      return true;
    },

    /** Index an admitted socket by its auth session; closed if revoked. */
    authorise(ws) {
      index(byAuthSession, ws.sessionKey, ws);
      if (revoked.has(ws.sessionKey)) {
        fail(ws, ERROR_CODES.SIGNED_OUT, "Signed out", CLOSE_CODES.SIGNED_OUT);
      }
    },

    /** A socket closed: out of every index. */
    remove(ws) {
      if (ws.account) unindex(byAccount, ws.account.id, ws);
      if (ws.sessionKey) unindex(byAuthSession, ws.sessionKey, ws);
      if (ws.session !== undefined) unindex(bySession, ws.session, ws);
    },

    /** Has session `id` any open socket, joined or not? */
    connected(id) {
      return bySession.has(id);
    },

    /** Account `id`'s open sockets, in any session. */
    ofAccount(id) {
      return byAccount.get(id) ?? [];
    },

    /**
     * Does `member` have an open socket for `session` (joined, or still
     * joining or loading it), other than those in `except`?
     */
    present(session, member, except = new Set()) {
      return [...(byAccount.get(member) ?? [])].some(
        (ws) =>
          ws.session === session.id &&
          !except.has(ws) &&
          ws.readyState === WebSocket.OPEN,
      );
    },

    /**
     * Close the sockets of these auth sessions with 4002 (`reason`), and
     * of any that connect in the next REVOKED_MEMORY. Returns those closed.
     */
    revoke(keys, reason) {
      const t = now();
      for (const [key, at] of revoked) {
        if (t - at > REVOKED_MEMORY) revoked.delete(key);
      }
      const closing = new Set();
      for (const key of keys) {
        revoked.set(key, t);
        for (const ws of byAuthSession.get(key) ?? []) {
          logger.info("closed a signed-out socket", { session: ws.session });
          fail(ws, ERROR_CODES.SIGNED_OUT, reason, CLOSE_CODES.SIGNED_OUT);
          closing.add(ws);
        }
      }
      return closing;
    },

    /** Move the sockets of auth session `from` to its replacement `to`. */
    moveSession(from, to) {
      for (const ws of byAuthSession.get(from) ?? []) {
        unindex(byAuthSession, from, ws);
        ws.sessionKey = to;
        index(byAuthSession, to, ws);
      }
    },

    /** The auth sessions (sessionKey values) with an open socket. */
    authSessionKeys() {
      return [...byAuthSession.keys()];
    },
  };
}

module.exports = { createSockets };
