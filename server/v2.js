// The /v2/<session> protocol: the server hosts the game engine for live
// games (ADR 0001, #60 step 2). Clients join as a member, send engine
// commands, and receive only their own view. The wire format is in
// engine/protocol.ts and server/README.md.
//
// Each active session lives in memory (`live`) and is written through to the
// SessionStore after every change. Node runs everything below on one thread,
// and state changes are synchronous, so commands in a session are applied in
// arrival order without locks. The only await is loading a session.
const WebSocket = require("ws");
const { apply, createGame, view } = require("../engine/index.ts");
const {
  CLOSE_CODES,
  ERROR_CODES,
  PROTOCOL_VERSION,
  parseClientMessage,
} = require("../engine/protocol.ts");
const { verifyMember } = require("./identity");

const SYSTEM = { kind: "system" };
const MAX_TIMEOUT = 2 ** 31 - 1; // setTimeout's limit (about 24.8 days)

/**
 * @param {object} options
 * @param {import("./sessions").SessionStore} options.store
 * @param {number} options.sessionTtl ms a session survives with nobody connected
 * @param {object} options.logger
 * @param {{outgoing: () => void, applied: () => void, rejected: () => void}} options.count
 * @param {() => number} [options.now]
 */
function createHub({ store, sessionTtl, logger, count, now = Date.now }) {
  /**
   * session id -> { id, state, version, sockets, voteTimer, expiryTimer,
   * expiresAt, saving }. `version` is the store version of the last write.
   */
  const live = new Map();
  const loading = new Map();
  let closed = false;

  function send(ws, message) {
    if (ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify(message));
    count.outgoing();
  }

  /** Send an error; fatal ones (with a close code) then close the socket. */
  function fail(ws, code, message, closeCode) {
    send(ws, { t: "error", code, message });
    if (closeCode) ws.close(closeCode, message);
  }

  // ------------------------------------------------------------- sessions

  function newSession(id, state, version = 0) {
    const session = {
      id,
      state,
      version,
      sockets: new Set(),
      voteTimer: null,
      expiryTimer: null,
      expiresAt: null,
      saving: Promise.resolve(),
    };
    live.set(id, session);
    return session;
  }

  /** The live session, loading it from the store if needed; undefined if none. */
  function open(id) {
    if (live.has(id)) return Promise.resolve(live.get(id));
    if (!loading.has(id)) {
      const promise = store.get(id).then(
        (record) => {
          loading.delete(id);
          if (live.has(id) || !record) return live.get(id);
          const session = newSession(id, record.state, record.version);
          // nobody is connected to a session that was just loaded
          for (const member of Object.values(session.state.members)) {
            if (member.connected) {
              change(session, SYSTEM, {
                type: "setConnected",
                member: member.id,
                connected: false,
              });
            }
          }
          const { nomination } = session.state.public;
          if (nomination?.inProgress && !nomination.paused) {
            scheduleTick(session, nomination.speedMs);
          }
          startExpiry(session, record.expiresAt ?? now() + sessionTtl);
          logger.info("session loaded", { session: id });
          return session;
        },
        (error) => {
          loading.delete(id);
          throw error;
        },
      );
      loading.set(id, promise);
    }
    return loading.get(id);
  }

  function persist(session) {
    session.version += 1;
    const record = {
      state: session.state,
      expiresAt: session.expiresAt,
      version: session.version,
    };
    session.saving = session.saving
      .then(() => store.set(session.id, record))
      .catch((error) => {
        if (error.code === "version_conflict") {
          // someone else (another server process) wrote a newer state; theirs
          // is kept
          logger.warn("stale session write rejected", {
            session: session.id,
            version: record.version,
          });
        } else {
          logger.error("saving session failed", {
            session: session.id,
            error,
          });
        }
      });
  }

  function startExpiry(session, at) {
    clearTimeout(session.expiryTimer);
    session.expiresAt = at;
    persist(session);
    if (closed) return;
    session.expiryTimer = setTimeout(
      () => expire(session),
      Math.min(Math.max(at - now(), 0), MAX_TIMEOUT),
    );
    session.expiryTimer.unref();
  }

  function stopExpiry(session) {
    clearTimeout(session.expiryTimer);
    session.expiryTimer = null;
    session.expiresAt = null;
  }

  function expire(session) {
    if (session.sockets.size) return;
    if (session.expiresAt > now()) {
      // the TTL was longer than one setTimeout can wait
      return startExpiry(session, session.expiresAt);
    }
    clearTimeout(session.voteTimer);
    live.delete(session.id);
    session.saving = session.saving
      .then(() => store.delete(session.id))
      .catch((error) => {
        logger.error("deleting session failed", { session: session.id, error });
      });
    logger.info("session expired", { session: session.id });
  }

  // ------------------------------------------------------- state changes

  /**
   * Apply a command and keep the new state. Effects are returned, not
   * performed, so callers can send views first.
   */
  function change(session, actor, command) {
    let result;
    try {
      result = apply(session.state, actor, command);
    } catch (error) {
      // a bug in a handler (the engine validates payloads first); state is
      // untouched
      logger.warn("command failed", {
        session: session.id,
        command: String(command.type).slice(0, 32),
        error,
      });
      result = { ok: false, error: "invalid command" };
    }
    if (!result.ok) return result;
    session.state = result.state;
    persist(session);
    return result;
  }

  /** Send each connected socket its own member's view, and nobody else's. */
  function broadcastViews(session) {
    const views = new Map();
    for (const ws of session.sockets) {
      if (!views.has(ws.memberId)) {
        views.set(
          ws.memberId,
          JSON.stringify({ t: "view", view: view(session.state, ws.memberId) }),
        );
      }
      if (ws.readyState !== WebSocket.OPEN) continue;
      ws.send(views.get(ws.memberId));
      count.outgoing();
    }
  }

  /**
   * Perform a command's effects. `origin` is the socket that sent the
   * command (none for the vote clock's ticks).
   */
  function perform(session, effects, origin = null) {
    for (const effect of effects) {
      switch (effect.type) {
        case "notify":
          // only the member concerned hears about it
          for (const ws of session.sockets) {
            if (ws.memberId === effect.to) send(ws, { t: "effect", effect });
          }
          break;
        case "voteClock":
          if (effect.action === "schedule") {
            scheduleTick(session, effect.afterMs);
          } else {
            clearTimeout(session.voteTimer);
            session.voteTimer = null;
          }
          break;
        case "analytics":
          // the browser that acted reports it, timing phases on its own clock
          if (origin) send(origin, { t: "effect", effect });
          break;
        default:
          break;
      }
    }
  }

  /** The server-side vote clock: one pending tick per session. */
  function scheduleTick(session, afterMs) {
    clearTimeout(session.voteTimer);
    session.voteTimer = null;
    if (closed) return;
    session.voteTimer = setTimeout(() => {
      session.voteTimer = null;
      if (live.get(session.id) !== session) return;
      const result = change(session, SYSTEM, { type: "tickVote" });
      if (!result.ok) return;
      broadcastViews(session);
      perform(session, result.effects);
    }, afterMs);
  }

  // ------------------------------------------------------------- messages

  async function join(ws, { member: { id, secret, name }, as }) {
    if (ws.memberId || ws.joining) {
      return fail(ws, ERROR_CODES.ALREADY_JOINED, "Already joined");
    }
    if (!verifyMember(id, secret)) {
      logger.info("rejected member secret", { session: ws.session });
      return fail(
        ws,
        ERROR_CODES.AUTH_FAILED,
        "Member secret failed to validate.",
        CLOSE_CODES.AUTH_FAILED,
      );
    }
    ws.joining = true;
    let session;
    try {
      session = await open(ws.session);
    } catch (error) {
      logger.error("loading session failed", { session: ws.session, error });
      ws.close(1011, "Session store unavailable");
      return;
    }
    ws.joining = false;
    if (ws.readyState !== WebSocket.OPEN || closed) return;

    let created = false;
    if (!session) {
      if (as !== "storyteller") {
        return fail(
          ws,
          ERROR_CODES.NO_SESSION,
          "No storyteller has started this session yet.",
          CLOSE_CODES.NO_SESSION,
        );
      }
      session = newSession(ws.session, createGame());
      created = true;
      logger.info("session created", { session: ws.session });
    }

    const existing = session.state.members[id];
    // only a member who is a storyteller in this game may join as one: the
    // creator, or someone promoted later (#3)
    if (as === "storyteller" && !created && existing?.kind !== "storyteller") {
      logger.info("rejected storyteller join", { session: session.id });
      return fail(
        ws,
        ERROR_CODES.NOT_STORYTELLER,
        "This session already has a storyteller.",
        CLOSE_CODES.NOT_STORYTELLER,
      );
    }

    let changed = false;
    if (!existing) {
      changed = change(session, SYSTEM, {
        type: "addMember",
        member: { id, kind: as, name },
      }).ok;
    } else if (!existing.connected) {
      changed = change(session, SYSTEM, {
        type: "setConnected",
        member: id,
        connected: true,
      }).ok;
    }
    ws.memberId = id;
    session.sockets.add(ws);
    stopExpiry(session);
    persist(session);

    const me = session.state.members[id];
    logger.info("joined", {
      session: session.id,
      kind: me.kind,
      resumed: !!existing,
    });
    send(ws, {
      t: "welcome",
      protocol: PROTOCOL_VERSION,
      session: session.id,
      me,
    });
    if (changed) broadcastViews(session);
    else send(ws, { t: "view", view: view(session.state, id) });
  }

  function command(ws, { id, command }) {
    if (!ws.memberId) {
      return fail(ws, ERROR_CODES.NOT_JOINED, "Join before sending commands");
    }
    const session = live.get(ws.session);
    // every command is applied as the authenticated member (#1)
    const result = change(
      session,
      { kind: "member", id: ws.memberId },
      command,
    );
    const kind = session.state.members[ws.memberId]?.kind;
    logger.debug("command", {
      session: session.id,
      kind,
      command: String(command.type).slice(0, 32),
      ok: result.ok,
    });
    if (result.ok) {
      count.applied();
      broadcastViews(session);
      perform(session, result.effects, ws);
      send(ws, { t: "result", id, ok: true });
    } else {
      count.rejected();
      send(ws, { t: "result", id, ok: false, error: result.error });
    }
  }

  return {
    /** Number of sessions held in memory. */
    get size() {
      return live.size;
    },

    /** A socket connected to /v2/<sessionId>. */
    connection(ws, sessionId) {
      ws.session = sessionId;
    },

    /** One text message from a socket (already rate-limited by the caller). */
    message(ws, text) {
      const message = parseClientMessage(text);
      if (!message) {
        logger.debug("dropped invalid message", {
          session: ws.session,
          bytes: text.length,
        });
        return fail(ws, ERROR_CODES.BAD_MESSAGE, "Malformed message");
      }
      switch (message.t) {
        case "join":
          return join(ws, message).catch((error) => {
            logger.error("join failed", { session: ws.session, error });
            ws.close(1011, "Internal error");
          });
        case "command":
          return command(ws, message);
        case "ping":
          return send(ws, { t: "pong" });
      }
    },

    /** A socket closed: mark its member disconnected, keep them in the game. */
    disconnect(ws) {
      const session = live.get(ws.session);
      if (!ws.memberId || !session || !session.sockets.delete(ws)) return;
      const stillHere = [...session.sockets].some(
        (other) => other.memberId === ws.memberId,
      );
      if (!stillHere) {
        const result = change(session, SYSTEM, {
          type: "setConnected",
          member: ws.memberId,
          connected: false,
        });
        if (result.ok) broadcastViews(session);
      }
      logger.info("left", { session: session.id });
      if (!session.sockets.size) startExpiry(session, now() + sessionTtl);
    },

    /** Stop all timers. Sessions stay in the store. */
    close() {
      closed = true;
      for (const session of live.values()) {
        clearTimeout(session.voteTimer);
        clearTimeout(session.expiryTimer);
      }
    },

    /** Resolves once every pending store write has finished (for shutdown and tests). */
    flush() {
      return Promise.all([...live.values()].map((s) => s.saving));
    },
  };
}

module.exports = { createHub };
