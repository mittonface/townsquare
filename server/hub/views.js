// Sending views: each connected socket gets its own member's view, and
// nobody else's (ADR 0001). A member whose view didn't change gets none,
// and a socket that is behind gets only the latest once it has caught up
// (#158).
const WebSocket = require("ws");
// every view here is serialised at once and dropped: no copies (#158)
const { viewToSend: view } = require("../../engine/index.ts");

/**
 * @param {object} options
 * @param {object} options.count
 * @param {ReturnType<typeof import("./sockets").createSockets>} options.sockets
 * @param {(session: object) => boolean} options.current is `session` still
 *   the live one (not closed meanwhile)?
 * @param {Function} options.guarded (guards.js)
 * @param {number} options.viewBacklog bytes waiting on a socket past which
 *   views are held back
 */
function createViews({ count, sockets, current, guarded, viewBacklog }) {
  /** Send each connected socket its own member's view, and nobody else's. */
  function broadcastViews(session) {
    // one view per member, serialised once without its version: a socket
    // whose member sees nothing new since its last view gets none (#158)
    const bodies = new Map();
    for (const ws of session.sockets) {
      if (ws.readyState !== WebSocket.OPEN) continue;
      let body = bodies.get(ws.memberId);
      if (body === undefined) {
        body = viewBody(session, ws.memberId);
        bodies.set(ws.memberId, body);
      }
      if (body !== ws.sentView) sendView(ws, session, body);
    }
  }

  /** `member`'s view as JSON, without `version` (which every change bumps). */
  function viewBody(session, member) {
    const { version, ...rest } = view(session.state, member);
    void version;
    return JSON.stringify(rest);
  }

  /**
   * Send a view, or, while the socket has over `viewBacklog` bytes still to
   * send, hold it back: the socket gets the latest view once it has caught
   * up (`caughtUp`), not every one in between (#158).
   */
  function sendView(ws, session, body = viewBody(session, ws.memberId)) {
    if (!sockets.writable(ws)) return;
    if (ws.bufferedAmount > viewBacklog) {
      ws.viewBehind = true;
      return;
    }
    ws.viewBehind = false;
    ws.sentView = body;
    const version = session.state.version;
    ws.send(`{"t":"view","view":{"version":${version},${body.slice(1)}}`, () =>
      caughtUp(ws, session),
    );
    count.outgoing();
  }

  /** A view was written out: send the latest if one was held back. */
  function caughtUp(ws, session) {
    if (!ws.viewBehind || ws.bufferedAmount > viewBacklog) return;
    if (!current(session) || !session.sockets.has(ws)) return;
    guarded("message", "sending a held-back view failed", {}, () =>
      sendView(ws, session),
    );
  }

  return { broadcastViews, sendView };
}

module.exports = { createViews };
