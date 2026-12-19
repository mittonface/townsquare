// The /v2/<session> protocol: the server hosts the game engine for live
// games (ADR 0001, #60 step 2). Clients join as a member, send engine
// commands, and receive only their own view. The wire format is in
// engine/protocol.ts and server/README.md.
//
// Every socket was authenticated during the upgrade (server.js): it carries
// the account behind its session cookie (ADR 0002). The member a socket joins
// as is that account (hub/accounts.js). Account changes reach live games
// through renameAccount(), setAccountAvatar(), setAccountPronouns(),
// revokeSessions() and removeAccount().
//
// Each active session lives in memory and is written through to the
// SessionStore after every change. Node runs everything below on one thread,
// and state changes are synchronous, so commands in a session are applied in
// arrival order without locks. The only await is loading a session.
//
// createHub is the composition root of the hub's parts (server/hub/):
//
// - sessions.js: sessions in memory, loading, writing, closing, sweeping
// - sockets.js: open sockets, their indexes, caps, revocation and sending
// - views.js: each socket's own view, held back while it is behind
// - voiceEnforcer.js: who may be in a voice room, with which camera grant
// - clocks.js: the vote clock, storyteller claims, listener id pruning
// - effects.js: a change's effects, history included
// - protocol.js: the client's messages (join, command, voiceToken)
// - accounts.js: account changes reaching live games
// - sandbox.js: sandbox games' bots and "view as" (#248)
// - guards.js: bugs caught, logged and counted (#154)
//
// and owns the one way a session's state changes: change(), and
// changeAndPublish() to send the views and perform the effects too.
const { apply, PICK_TICK_MS } = require("../engine/index.ts");
const { CLOSE_CODES, ERROR_CODES } = require("../engine/protocol.ts");
const { createGuards } = require("./hub/guards");
const { createSockets } = require("./hub/sockets");
const { createViews } = require("./hub/views");
const { createSessions, SYSTEM } = require("./hub/sessions");
const { createVoiceEnforcer } = require("./hub/voiceEnforcer");
const { createClocks } = require("./hub/clocks");
const { createEffects } = require("./hub/effects");
const { createProtocol, CHAT_RATE_LIMITED } = require("./hub/protocol");
const { createAccountEvents } = require("./hub/accounts");

/**
 * Backpressure (#158): past this many bytes waiting to go out on a socket,
 * views are no longer queued on it; it gets the latest one once it has
 * caught up. A view is ~40 KB, so this is ~25 of them.
 */
const VIEW_BACKLOG = 1024 * 1024;
/** Past this many bytes waiting on a socket, it is stuck: terminated. */
const MAX_BACKLOG = 8 * 1024 * 1024;
/**
 * Sockets one account may have open on a server (#158): tabs and devices.
 * More are closed as rate limited (4003), so the client retries later.
 */
const MAX_SOCKETS_PER_ACCOUNT = 5;
/**
 * Spectators one session may have (#158): each gets its own view on every
 * change they can see. One already in the game comes back as usual.
 */
const MAX_SPECTATORS = 50;

/**
 * @param {object} options
 * @param {import("./sessions").SessionStore} options.store
 * @param {number} options.sessionTtl ms with nobody at all connected after
 *   which a session closes for good (#145): see sweepSessions
 * @param {object} options.logger
 * @param {{write: (session: string, record: object) => Promise<{written: boolean}>}} [options.history]
 *   writes finished games to the database (server/history); none in memory mode
 * @param {Record<string, Function>} options.count the server's counters
 *   (server.js `count`, tests/server/counters.test.js). `failed(where)`: a
 *   bug was caught (#154) in a "message", "disconnect", "timer",
 *   "account" change, "voice" webhook or "shutdown" write
 * @param {() => number} [options.now]
 * @param {{viewBacklog?: number, maxBacklog?: number,
 *   socketsPerAccount?: number, spectators?: number}} [options.limits]
 *   **tests only**: overrides of VIEW_BACKLOG, MAX_BACKLOG,
 *   MAX_SOCKETS_PER_ACCOUNT and MAX_SPECTATORS
 * @param {number} [options.storytellerGrace] ms with no storyteller
 *   connected before the role opens to claims (ADR 0001 section 3)
 * @param {{setTimeout: Function, clearTimeout: Function}} [options.timers]
 *   the clock of the vote clock, storyteller grace and voice timers (tests
 *   replace it)
 * @param {ReturnType<typeof import("./voice").createVoice> | null} [options.voice]
 *   mints LiveKit tokens (#38); null: voice is off
 * @param {number} [options.voiceGrace] ms a member's last socket may be
 *   gone before they are removed from the voice room too
 * @param {number} [options.voiceRetryMs] wait before retrying a failed
 *   removal from the voice room
 * @param {{burst: number, perSecond: number}} [options.chatRateLimit] chat
 *   messages per member (all their sockets together); refused past it
 * @param {number} [options.voiceStartupGrace] ms after start during which
 *   the voice sweep and webhook remove nobody
 * @param {number} [options.startupGrace] ms after start during which no
 *   session closes, so clients have time to reconnect after a restart
 * @param {number} [options.listenerPruneMs] the grid on which retired
 *   listener ids are dropped (hub/clocks.js schedulePrune)
 * @param {number} [options.failureLogMs] ms between logged session write
 *   failures; the ones between are summarised (#258)
 * @param {number} [options.persistDelay] ms a change waits for others to be
 *   written with it (hub/sessions.js write); flush() and closing don't wait
 * @param {(accountId: string) => boolean} [options.sandboxAllowed] may this
 *   account host sandbox games and drive their bots (#248)? Nobody by
 *   default (hub/sandbox.js sandboxAllowList)
 */
function createHub({
  store,
  sessionTtl,
  logger,
  count,
  history = null,
  now = Date.now,
  limits = {},
  storytellerGrace = 5 * 60 * 1000,
  timers = { setTimeout, clearTimeout },
  voice = null,
  voiceGrace = 45 * 1000,
  voiceRetryMs = 1000,
  voiceStartupGrace = 2 * 60 * 1000,
  startupGrace = 2 * 60 * 1000,
  chatRateLimit,
  listenerPruneMs = 60 * 1000,
  persistDelay,
  failureLogMs,
  sandboxAllowed = () => false,
}) {
  const startedAt = now();
  let closed = false;
  const isClosed = () => closed;

  const { crashed, guarded, timerBody } = createGuards({ logger, count });
  const sockets = createSockets({
    logger,
    count,
    now,
    maxBacklog: limits.maxBacklog ?? MAX_BACKLOG,
    socketsPerAccount: limits.socketsPerAccount ?? MAX_SOCKETS_PER_ACCOUNT,
  });
  const sessions = createSessions({
    store,
    logger,
    count,
    now,
    startedAt,
    sessionTtl,
    startupGrace,
    persistDelay,
    failureLogMs,
    isClosed,
    connected: sockets.connected,
    onLoad: loaded,
    onClose: stopTimers,
    onEnded: (id) => voiceEnforcer.deleteRoom(id),
    onReplaced: leaveReplaced,
  });
  const current = sessions.current;
  const views = createViews({
    count,
    sockets,
    current,
    guarded,
    viewBacklog: limits.viewBacklog ?? VIEW_BACKLOG,
  });
  const voiceEnforcer = createVoiceEnforcer({
    voice,
    logger,
    count,
    timers,
    now,
    startedAt,
    voiceGrace,
    voiceRetryMs,
    voiceStartupGrace,
    getSession: sessions.get,
    present: sockets.present,
    isClosed,
    guarded,
    timerBody,
  });
  const clocks = createClocks({
    logger,
    timers,
    now,
    isClosed,
    current,
    change,
    changeAndPublish,
    timerBody,
    storytellerGrace,
    listenerPruneMs,
  });
  const effects = createEffects({
    logger,
    count,
    history,
    send: sockets.send,
    clocks,
  });
  const protocol = createProtocol({
    store,
    logger,
    count,
    now,
    sessions,
    sockets,
    views,
    voiceEnforcer,
    voice,
    change,
    publish,
    changeAndPublish,
    crashed,
    guarded,
    isClosed,
    maxSpectators: limits.spectators ?? MAX_SPECTATORS,
    chatRateLimit,
    sandboxAllowed,
  });
  const accounts = createAccountEvents({
    logger,
    sockets,
    sessions,
    voiceEnforcer,
    changeAndPublish,
    guarded,
  });

  // ------------------------------------------------------- state changes

  /**
   * Apply a command and keep the new state. Effects are returned, not
   * performed, so callers can send views first.
   */
  function change(session, actor, command) {
    // closed meanwhile (an await between finding it and changing it), or
    // shutting down: the change would be lost, or bring the session back
    if (!sessions.writable(session)) {
      return { ok: false, error: "session closed" };
    }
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
    const before = session.state;
    session.state = result.state;
    sessions.persist(session);
    voiceEnforcer.leaveVoice(session, before);
    voiceEnforcer.syncCameras(session, before);
    clocks.watchStorytellers(session);
    clocks.schedulePrune(session);
    return result;
  }

  /**
   * Make a change public: everyone gets their view, then its effects are
   * performed. `origin` is the socket that sent the command, if any.
   */
  function publish(session, effectList, origin = null) {
    views.broadcastViews(session);
    effects.perform(session, effectList, origin);
  }

  /**
   * Apply a command and, if it took, publish it (views, then effects): a
   * member's command, the vote clock's tick, and the system's own changes
   * (an account's name, avatar or deletion, a listener id, a pruned one,
   * claims opening). The system's commands have no effects a client hears
   * of today; they go through perform all the same.
   */
  function changeAndPublish(session, actor, command, origin = null) {
    const result = change(session, actor, command);
    if (result.ok) publish(session, result.effects, origin);
    return result;
  }

  /** A stored session was just loaded: nobody is connected to it. */
  function loaded(session) {
    for (const member of Object.values(session.state.members)) {
      // bots (#248) have no socket: they stay as the storyteller left them
      if (member.connected && !member.bot) {
        change(session, SYSTEM, {
          type: "setConnected",
          member: member.id,
          connected: false,
        });
      }
    }
    const { nomination } = session.state.public;
    if (nomination?.inProgress && !nomination.paused) {
      clocks.scheduleTick(session, nomination.speedMs);
    }
    // a pick vote (#355) still counting down carries on from where it was
    const { pick } = session.state.public;
    if (pick && pick.remaining > 0) {
      clocks.schedulePickTick(session, PICK_TICK_MS);
    }
  }

  /**
   * `session` ended elsewhere and its name was hosted again (#281): its
   * clients here are told it has ended, as if it had closed.
   */
  function leaveReplaced(session) {
    for (const ws of [...session.sockets]) {
      sockets.fail(
        ws,
        ERROR_CODES.SESSION_ENDED,
        "This session has ended.",
        CLOSE_CODES.SESSION_ENDED,
      );
    }
  }

  /** `session` is closing, or the hub is: no more timers for it. */
  function stopTimers(session) {
    clocks.stop(session);
    voiceEnforcer.cancelExits(session);
  }

  return {
    /** Number of sessions held in memory. */
    get size() {
      return sessions.live.size;
    },

    /**
     * A socket connected to /v2/<sessionId>, authenticated as `auth`
     * (`{ account: { id, displayName }, sessionKey }`).
     */
    connection(ws, sessionId, auth) {
      // tabs and devices of one account: past the cap, refused (#158)
      if (!sockets.admit(ws, sessionId, auth)) return;
      // coming back: don't take them out of voice while this joins
      const session = sessions.get(sessionId);
      if (session) voiceEnforcer.cancelExit(session, ws.account.id);
      sockets.authorise(ws);
    },

    /**
     * An account's display name changed (PATCH /api/me): rename its member
     * in every live session it is in, so everyone sees it at once. Sessions
     * that aren't loaded are corrected when the account next joins.
     */
    renameAccount(account) {
      accounts.renameAccount(account);
    },

    /**
     * An account's avatar changed (#150, /api/me/avatar): show the new one
     * in every live session it is in, at once, day or night. Sessions that
     * aren't loaded are corrected when the account next joins.
     */
    setAccountAvatar(account) {
      accounts.setAccountAvatar(account);
    },

    /**
     * An account's pronouns changed (#307, PATCH /api/me): show them in
     * every live session it is in, at once, day or night. Sessions that
     * aren't loaded are corrected when the account next joins.
     */
    setAccountPronouns(account) {
      accounts.setAccountPronouns(account);
    },

    /**
     * These auth sessions ended (logout, or a password change elsewhere):
     * close their sockets with 4002. Their members stay in the games,
     * disconnected, as when a tab closes.
     */
    revokeSessions(keys, reason = "Signed out") {
      accounts.revokeSessions(keys, reason);
    },

    /** Move the sockets of auth session `from` to its replacement `to`. */
    moveSession(from, to) {
      sockets.moveSession(from, to);
    },

    /** The auth sessions (sessionKey values) with an open socket. */
    authSessionKeys() {
      return sockets.authSessionKeys();
    },

    /**
     * An account was deleted (ADR 0002 section 7): close its sockets at
     * once with 4006 account_deleted (the client goes back to the offline
     * grimoire) and remove its member, as `system`, from every live session
     * it is in. Their seat stays, empty. `stored` names sessions in the
     * store that have the member but may not be loaded; they are loaded
     * first. Safe to call twice.
     */
    removeAccount(id, stored = []) {
      return accounts.removeAccount(id, stored);
    },

    /**
     * One text message from a socket (already rate-limited by the caller).
     * Never throws or rejects: a bug closes this socket with 1011 (#154).
     */
    message(ws, text) {
      return protocol.message(ws, text);
    },

    /** A socket closed: mark its member disconnected, keep them in the game. */
    disconnect(ws) {
      if (ws.refused) return;
      sockets.remove(ws);
      guarded(
        "disconnect",
        "handling a disconnect failed",
        { session: ws.session },
        () => protocol.disconnected(ws),
      );
    },

    /**
     * LiveKit says `identity` joined room `room` (its participant_joined
     * webhook): remove them unless they may be there, e.g. a modified
     * client rejoining with a token it kept after a removal.
     */
    voiceParticipantJoined(room, identity, camera = null) {
      voiceEnforcer.participantJoined(room, identity, camera);
    },

    /**
     * LiveKit says `identity` published a track (its track_published
     * webhook): a camera published while the game doesn't allow it (a
     * modified client, or a grant change that hasn't landed) loses the
     * camera grant, which unpublishes it (#129).
     */
    voiceTrackPublished(room, identity, track) {
      voiceEnforcer.trackPublished(room, identity, track);
    },

    /**
     * The backstop for missed webhooks: list the participants of every
     * voice room whose session is loaded here and remove whoever may not
     * be there. Nothing in the startup grace; one sweep at a time (a
     * call while one runs returns at once).
     */
    sweepVoice() {
      return voiceEnforcer.sweep();
    },

    /**
     * Close every session nobody has been connected to for `sessionTtl`
     * (#145): those held here, and those only in the store (left behind by
     * a restart nobody came back to; one stored while someone was
     * connected counts from this server's start). Nothing in the first
     * `startupGrace` after start; one sweep at a time. Resolves once the
     * store has ended them.
     */
    sweepSessions() {
      return sessions.sweep();
    },

    /**
     * Stop all timers and accept no more changes, then write each session
     * that anyone is connected to once more, with everyone disconnected and
     * empty from now (#155). The server awaits flush() before it closes the
     * sockets, so clients reconnecting to a new task load this last state,
     * and nothing from here overwrites what they do there. Sessions stay in
     * the store.
     */
    close() {
      if (closed) return;
      closed = true;
      for (const session of sessions.live.values()) {
        stopTimers(session);
        guarded(
          "shutdown",
          "writing a session on shutdown failed",
          { session: session.id },
          () => sessions.writeLast(session),
        );
      }
    },

    /**
     * Resolves once every pending store write has finished, sessions being
     * closed and a sweep included, and nothing new started meanwhile (for
     * shutdown and tests).
     */
    flush() {
      return sessions.flush();
    },
  };
}

module.exports = { createHub, CHAT_RATE_LIMITED };
