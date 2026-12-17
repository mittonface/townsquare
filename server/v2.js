// The /v2/<session> protocol: the server hosts the game engine for live
// games (ADR 0001, #60 step 2). Clients join as a member, send engine
// commands, and receive only their own view. The wire format is in
// engine/protocol.ts and server/README.md.
//
// Every socket was authenticated during the upgrade (server.js): it carries
// the account behind its session cookie (ADR 0002). The member a socket joins
// as is that account: member id = account id, name = display name, avatar =
// the account's avatar (#150). Account changes reach live games through
// renameAccount(), setAccountAvatar() and revokeSessions().
//
// Each active session lives in memory (`live`) and is written through to the
// SessionStore after every change. Node runs everything below on one thread,
// and state changes are synchronous, so commands in a session are applied in
// arrival order without locks. The only await is loading a session.
const crypto = require("crypto");
const WebSocket = require("ws");
const {
  apply,
  createGame,
  mayPublishCamera,
  normalizeState,
  // every view here is serialised at once and dropped: no copies (#158)
  viewToSend: view,
  voiceIdentity,
} = require("../engine/index.ts");
const {
  CLOSE_CODES,
  ERROR_CODES,
  PROTOCOL_VERSION,
  parseClientMessage,
} = require("../engine/protocol.ts");
const { MAX_NAME } = require("../engine/core.ts");
const { sameAvatar } = require("../engine/avatars.ts");

/** An API account's avatar as an engine member's: just the URLs, or null. */
function memberAvatar(avatar) {
  return avatar ? { src: avatar.src, still: avatar.still } : null;
}
const { createTokenBucket } = require("./tokenBucket");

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
/** Chat messages per member and session (#112): a burst, then 1 every 2 s. */
const CHAT_RATE_LIMIT = { burst: 8, perSecond: 0.5 };
/** The error a rate-limited chat message gets (the socket stays open). */
const CHAT_RATE_LIMITED = "slow down: too many chat messages";
/**
 * How long a session write waits for more changes to write with it (#157):
 * at most 4 writes a second per session, however busy it is. A crash loses
 * at most this much; a shutdown or deploy flushes first.
 */
const PERSIST_DELAY = 250;

const SYSTEM = { kind: "system" };
/** How long a revoked auth session's key is remembered (see revokeSessions). */
const REVOKED_MEMORY = 60 * 1000;

/**
 * A display name as an engine member name. Accounts allow 40 code points;
 * the engine counts UTF-16 units, so a name with emoji is cut (never in the
 * middle of a character) to fit.
 */
function memberName(displayName) {
  let name = "";
  for (const char of displayName) {
    if (name.length + char.length > MAX_NAME) break;
    name += char;
  }
  return name;
}

/**
 * @param {object} options
 * @param {import("./sessions").SessionStore} options.store
 * @param {number} options.sessionTtl ms with nobody at all connected after
 *   which a session closes for good (#145): see sweepSessions
 * @param {object} options.logger
 * @param {{write: (session: string, record: object) => Promise<{written: boolean}>}} [options.history]
 *   writes finished games to the database (server/history); none in memory mode
 * @param {{outgoing: () => void, applied: () => void, rejected: () => void,
 *   historyWritten?: () => void, historyFailed?: () => void,
 *   failed?: (where: string) => void}} options.count `failed`: a bug was
 *   caught (#154) in a "message", "disconnect", "timer", "account" change,
 *   "voice" webhook or "shutdown" write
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
 *   listener ids are dropped (schedulePrune)
 * @param {number} [options.persistDelay] ms a change waits for others to be
 *   written with it (write); flush() and closing don't wait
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
  chatRateLimit = CHAT_RATE_LIMIT,
  listenerPruneMs = 60 * 1000,
  persistDelay = PERSIST_DELAY,
}) {
  const viewBacklog = limits.viewBacklog ?? VIEW_BACKLOG;
  const maxBacklog = limits.maxBacklog ?? MAX_BACKLOG;
  const socketsPerAccount = limits.socketsPerAccount ?? MAX_SOCKETS_PER_ACCOUNT;
  const maxSpectators = limits.spectators ?? MAX_SPECTATORS;
  const startedAt = now();
  /** A sweep is running (sweepVoice): the next one waits its turn. */
  let sweeping = false;
  /** The session sweep running now (sweepSessions), if any. */
  let sessionSweep = null;
  /**
   * session id -> { id, state, version, sockets, voteTimer, graceTimer,
   * emptySince, saving }. `version` is the store version of the last write.
   */
  const live = new Map();
  const loading = new Map();
  /** session id -> the promise of its closing (closeSession, end) */
  const ending = new Map();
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
  let closed = false;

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
    if (!writableSocket(ws)) return;
    ws.send(JSON.stringify(message));
    count.outgoing();
  }

  /**
   * Is `ws` open and keeping up? One with over `maxBacklog` bytes waiting
   * (a client that stopped reading) is terminated, not buffered for (#158).
   */
  function writableSocket(ws) {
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

  // ------------------------------------------------- bugs (#154)
  //
  // An exception anywhere below (a view() that can't read a stored state, a
  // socket that throws) must not take the process, and every other game on
  // it, down. Entry points and timers catch it, log and count it
  // (count.failed(where)), and close only the socket concerned with 1011,
  // so its client reconnects, or drop the timer.

  /** `ws`'s message (or join) hit a bug: close that socket only. */
  function crashed(ws, msg, error) {
    count.failed?.("message");
    logger.error(msg, { session: ws.session, error });
    try {
      ws.close(1011, "Internal error");
    } catch (closeError) {
      logger.warn("closing a socket failed", {
        session: ws.session,
        error: closeError,
      });
    }
  }

  /** Run `fn`; an exception is logged and counted as `where`, not thrown. */
  function guarded(where, msg, fields, fn) {
    try {
      return fn();
    } catch (error) {
      count.failed?.(where);
      logger.error(msg, { ...fields, error });
      return undefined;
    }
  }

  /**
   * A timer callback for `session` that logs and counts an exception
   * instead of throwing it; `onError` then cleans up (drops the timer).
   */
  function timerBody(name, session, fn, onError) {
    return () =>
      guarded(
        "timer",
        "a timer failed",
        { timer: name, session: session.id },
        () => {
          try {
            fn();
          } catch (error) {
            onError?.();
            throw error;
          }
        },
      );
  }

  /** An account change applied to one session: a bug there spares the rest. */
  function accountEvent(session, fn) {
    guarded(
      "account",
      "applying an account change failed",
      {
        session: session.id,
      },
      fn,
    );
  }

  // ------------------------------------------------------------- sessions

  function newSession(id, state, version = 0, persisted = false) {
    // two would split the game (and collide on `version`): callers check
    if (live.has(id)) throw new Error("session already live");
    const session = {
      id,
      state,
      version,
      sockets: new Set(),
      voteTimer: null,
      graceTimer: null,
      /** since when nobody has been connected; null while anyone is */
      emptySince: null,
      /** its row is in the store (history refers to it) */
      persisted,
      /** settles once the state as of now is written (write) */
      saving: Promise.resolve(),
      /** a write is queued that hasn't read the state yet (write) */
      queued: false,
      /** the queued write is to skip its wait (hurry) */
      hurried: false,
      /** ends the queued write's wait at once, while it waits */
      wake: null,
      recording: Promise.resolve(),
      /** member -> timer that removes them from voice (scheduleVoiceExit) */
      voiceExits: new Map(),
      /** member -> their chat token bucket (chatAllowed) */
      chatBuckets: new Map(),
    };
    live.set(id, session);
    return session;
  }

  /** The live session, loading it from the store if needed; undefined if none. */
  function open(id) {
    if (live.has(id)) return Promise.resolve(live.get(id));
    // closing now: wait, then load it only if it wasn't closed after all
    if (ending.has(id)) return ending.get(id).then(() => open(id));
    if (!loading.has(id)) {
      const promise = store.get(id).then(
        (record) => {
          loading.delete(id);
          if (live.has(id) || !record) return live.get(id);
          // saved by an older engine: fill in the fields added since
          const state = normalizeState(record.state);
          const session = newSession(id, state, record.version, true);
          // stored while someone was connected (the server stopped without
          // closing its sockets): nobody has been since this server started
          session.emptySince = record.emptySince ?? startedAt;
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

  /**
   * May `session` still change and be written? Not once it has closed (a
   * write would bring its stored row back) or the hub has (its last state
   * is written by close(), before the server closes its sockets) (#155).
   */
  function writable(session) {
    return !closed && live.get(session.id) === session;
  }

  /**
   * Is this server the one `session`'s clients are connected to? Then its
   * state is the one they see, and the one to keep.
   */
  function holding(session) {
    return writable(session) && session.sockets.size > 0;
  }

  /** Write the session through to the store, unless it may no longer change. */
  function persist(session) {
    if (writable(session)) write(session);
  }

  /**
   * Write the session's state to the store, coalesced (#157): at most one
   * write per session is in flight and one queued behind it, and the queued
   * one reads the state only when it starts, so it writes whatever is
   * latest then. A burst of changes is one or two writes, not one each, and
   * a slow or unreachable database holds at most two states per session in
   * memory, not one per change. The queued write first waits `persistDelay`
   * for more changes, unless hurried (flush, closing, shutdown).
   * `session.saving` settles once the state as of this call is written.
   */
  function write(session) {
    // bumped per change, so a version read now (closeSession) is the one
    // the queued write will use
    session.version += 1;
    if (session.queued) return;
    session.queued = true;
    // a new session's first write creates its row: no waiting for that
    if (!session.persisted) session.hurried = true;
    session.saving = session.saving
      .then(() => pause(session))
      .then(() => {
        session.queued = false;
        session.hurried = false;
        const record = {
          state: session.state,
          emptySince: session.emptySince,
          version: session.version,
        };
        return store.set(session.id, record).then(
          () => {
            session.persisted = true;
            count.sessionWritten?.();
          },
          (error) => writeFailed(session, record, error),
        );
      });
  }

  /** The queued write's wait for more changes; hurry() ends it at once. */
  function pause(session) {
    if (!(persistDelay > 0) || session.hurried) return undefined;
    return new Promise((resolve) => {
      const timer = setTimeout(wake, persistDelay);
      function wake() {
        clearTimeout(timer);
        session.wake = null;
        resolve();
      }
      session.wake = wake;
    });
  }

  /** Start `session`'s queued write, if any, without waiting. */
  function hurry(session) {
    if (!session.queued) return;
    session.hurried = true;
    session.wake?.();
  }

  function writeFailed(session, record, error) {
    if (error.code === "version_conflict") {
      // another server task wrote a newer state: during a deploy, the old
      // task still finishing. While the clients are connected here, ours is
      // what they see: write it over theirs (#155). The latest write here
      // does it; a write queued behind it would anyway.
      if (holding(session) && record.version === session.version) {
        return adopt(session);
      }
      logger.warn("stale session write rejected", {
        session: session.id,
        version: record.version,
      });
    } else {
      count.sessionWriteFailed?.();
      logger.error("saving session failed", {
        session: session.id,
        error,
      });
    }
    return undefined;
  }

  /**
   * Take the stored version of `session` as ours and write our state over
   * it (see write). Not if it was ended meanwhile: that would bring it back.
   */
  async function adopt(session) {
    const stored = await store.get(session.id);
    if (!stored || !holding(session)) return;
    logger.warn("session written elsewhere: keeping ours", {
      session: session.id,
      ours: session.version,
      theirs: stored.version,
    });
    session.version = Math.max(session.version, stored.version);
    write(session);
  }

  // ------------------------------------------------------ closing (#145)

  /**
   * Has nobody been connected to session `id` for `sessionTtl`, counting
   * from `emptySince`? Never within `startupGrace` of this server's start:
   * after a restart, clients are still reconnecting.
   */
  function due(id, emptySince, t = now()) {
    if (emptySince === null || bySession.has(id)) return false;
    if (t - startedAt < startupGrace) return false;
    return t - emptySince >= sessionTtl;
  }

  /**
   * End session `id` in the store (removed, its name remembered as ended)
   * once `before` has settled, then delete its voice room. Joins wait until
   * it is done (open). Failures are logged, and the next sweep tries again
   * from the store.
   */
  function end(id, version, emptySince, before = Promise.resolve()) {
    const done = before
      .then(() => store.end(id, { version, at: now() }))
      .then(
        (ended) => {
          if (!ended) {
            // written since (another server task holds it): not closed
            logger.warn("session not closed: written elsewhere", {
              session: id,
            });
            return;
          }
          logger.info("session closed", {
            session: id,
            emptyMs: now() - emptySince,
          });
          if (voice) deleteVoiceRoom(id);
        },
        (error) =>
          logger.error("closing session failed", { session: id, error }),
      )
      .finally(() => ending.delete(id));
    ending.set(id, done);
    return done;
  }

  /** Delete a closed session's LiveKit room, which disconnects anyone left. */
  function deleteVoiceRoom(id) {
    voice.deleteRoom(id).then(
      (deleted) => {
        if (deleted) logger.info("voice room deleted", { session: id });
      },
      (error) =>
        logger.warn("deleting the voice room failed", { session: id, error }),
    );
  }

  /**
   * Close a session held here that nobody has been connected to for
   * `sessionTtl`: out of memory at once, timers stopped, and ended in the
   * store after its pending writes (history refers to its stored row).
   * Game history already written stays; a game in progress records no
   * result.
   */
  function closeSession(session) {
    live.delete(session.id);
    cancelTick(session);
    cancelGrace(session);
    timers.clearTimeout(session.pruneTimer);
    session.pruneTimer = null;
    for (const member of [...session.voiceExits.keys()]) {
      cancelVoiceExit(session, member);
    }
    hurry(session);
    return end(
      session.id,
      session.version,
      session.emptySince,
      Promise.all([session.saving, session.recording]),
    );
  }

  /**
   * A socket for `session` closed: if it was the last one, nobody is
   * connected from now on (the 10 minutes start again).
   */
  function markEmpty(session) {
    if (bySession.has(session.id)) return;
    session.emptySince = now();
    persist(session);
  }

  // ------------------------------------------------------- state changes

  /**
   * Apply a command and keep the new state. Effects are returned, not
   * performed, so callers can send views first.
   */
  function change(session, actor, command) {
    // closed meanwhile (an await between finding it and changing it), or
    // shutting down: the change would be lost, or bring the session back
    if (!writable(session)) return { ok: false, error: "session closed" };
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
    persist(session);
    leaveVoice(session, before);
    syncCameras(session, before);
    watchStorytellers(session);
    schedulePrune(session);
    return result;
  }

  /**
   * Make a change public: everyone gets their view, then its effects are
   * performed. `origin` is the socket that sent the command, if any.
   */
  function publish(session, effects, origin = null) {
    broadcastViews(session);
    perform(session, effects, origin);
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

  /**
   * Retired listener ids (engine/voice.ts) are dropped only by
   * `pruneListeners`, in an update that does nothing else, so no id ever
   * vanishes as another appears (#161). One pending timer per session while
   * any id is retired, firing on a fixed `listenerPruneMs` grid rather than
   * a delay after the move, so its timing says less about whose id it was.
   */
  function schedulePrune(session) {
    if (session.pruneTimer || closed) return;
    if (session.state.voiceListeners.every((e) => e.member !== null)) return;
    session.pruneTimer = timers.setTimeout(
      () => {
        session.pruneTimer = null;
        if (live.get(session.id) !== session) return;
        changeAndPublish(session, SYSTEM, { type: "pruneListeners" });
      },
      listenerPruneMs - (now() % listenerPruneMs),
    );
    session.pruneTimer?.unref?.();
  }

  // ---------------------------------------------------------------- voice

  /**
   * Call `fn` (a LiveKit request) and pass its result to `done`. A failure
   * is retried once after `voiceRetryMs` (timer `name`); a second one goes
   * to `failed`. Not awaited.
   */
  function retryOnce(name, room, fn, done, failed) {
    const attempt = (retry) =>
      fn().then(done, (error) => {
        if (!retry) return failed(error);
        const timer = timers.setTimeout(
          timerBody(name, { id: room }, () => attempt(false)),
          voiceRetryMs,
        );
        timer?.unref?.();
        return undefined;
      });
    attempt(true);
  }

  /**
   * Remove `identity` from the session's voice room. A failure is retried
   * once, then logged (retryOnce).
   */
  function removeFromVoice(room, identity, why) {
    if (!voice) return;
    retryOnce(
      "voice retry",
      room,
      () => voice.removeParticipant(room, identity),
      (removed) => {
        if (removed) logger.info("removed from voice", { session: room, why });
      },
      (error) => {
        count.voiceRemoveFailed?.();
        logger.warn("removing from voice failed", {
          session: room,
          why,
          error,
        });
      },
    );
  }

  /**
   * Remove from the voice room everyone whose voice identity or right to
   * speak changed with the last command (a role change, a spectator moving,
   * leaving the game). Their token named the old identity and grant. Their
   * client sees the new view.voice: a spectator who moved asks for a new
   * listener id; anyone whose role changed has to join voice again
   * themselves (ADR 0001 section 7).
   */
  function leaveVoice(session, before) {
    if (!voice) return;
    for (const id of Object.keys(before.members)) {
      const was = voiceIdentity(before, id);
      if (was === null) continue;
      const now = voiceIdentity(session.state, id);
      const spoke = before.members[id].kind !== "spectator";
      const speaks =
        Object.hasOwn(session.state.members, id) &&
        session.state.members[id].kind !== "spectator";
      if (now === was && spoke === speaks) continue;
      removeFromVoice(session.id, was, "changed");
    }
  }

  /**
   * Grant or take away `identity`'s camera in the voice room (#129). A
   * failure is retried once, then logged (retryOnce).
   */
  function setCamera(room, identity, allowed, why) {
    if (!voice) return;
    retryOnce(
      "camera retry",
      room,
      () => voice.setCameraAllowed(room, identity, allowed),
      (done) => {
        if (done) {
          logger.info("camera grant changed", { session: room, allowed, why });
        }
      },
      (error) => {
        count.voiceCameraFailed?.();
        logger.warn("changing a camera grant failed", {
          session: room,
          allowed,
          why,
          error,
        });
      },
    );
  }

  /**
   * Keep everyone's camera grant in step with the game (#129): whoever may
   * no longer publish a camera (nightfall outside a storyteller
   * conversation, a storyteller's switch) loses it in LiveKit at once, so a
   * modified client can't stay visible; whoever may again gets it back.
   * Members whose voice identity changed are being removed (leaveVoice) and
   * rejoin with a new token.
   */
  function syncCameras(session, before) {
    if (!voice) return;
    for (const id of Object.keys(session.state.members)) {
      const identity = voiceIdentity(session.state, id);
      if (identity !== id || voiceIdentity(before, id) !== id) continue;
      if (before.members[id]?.kind === "spectator") continue;
      const now = mayPublishCamera(session.state, id);
      if (now === mayPublishCamera(before, id)) continue;
      setCamera(session.id, identity, now, now ? "allowed" : "not allowed");
    }
  }

  /**
   * May `identity` publish a camera in `session`'s room now? Null for an
   * identity that isn't a storyteller's or player's (spectators' tokens
   * can't publish anything).
   */
  function cameraRule(session, identity) {
    if (!Object.hasOwn(session.state.members, identity)) return null;
    if (session.state.members[identity].kind === "spectator") return null;
    return mayPublishCamera(session.state, identity);
  }

  /**
   * Bring a participant's camera grant in line with the game, given what
   * LiveKit says about them (`cameraAllowed`: their grant has the camera;
   * `camera`: they publish one). The backstop for a grant change that
   * failed or a token minted before the game changed. Same conditions as
   * checkVoiceParticipant.
   */
  function checkCamera(room, identity, { cameraAllowed, camera }, why) {
    if (now() - startedAt < voiceStartupGrace) return;
    const session = live.get(room);
    if (!session) return;
    const allowed = cameraRule(session, identity);
    if (allowed === null) return;
    if (!allowed && (cameraAllowed || camera)) {
      setCamera(room, identity, false, why);
    } else if (allowed && cameraAllowed === false) {
      setCamera(room, identity, true, why);
    }
  }

  /**
   * Does `member` have an open socket for `session` (joined, or still
   * joining or loading it), other than those in `except`?
   */
  function present(session, member, except = new Set()) {
    return [...(byAccount.get(member) ?? [])].some(
      (ws) =>
        ws.session === session.id &&
        !except.has(ws) &&
        ws.readyState === WebSocket.OPEN,
    );
  }

  /**
   * May `identity` be in `room`'s voice room now? Only as the current voice
   * identity of a member who has a socket in the session, or whose last
   * socket closed less than `voiceGrace` ago. Retired listener ids, old
   * role identities, signed-out members and anyone unknown may not.
   * `session` is the room's session, loaded in this process.
   */
  function mayBeInVoice(session, identity) {
    for (const member of Object.keys(session.state.members)) {
      if (voiceIdentity(session.state, member) !== identity) continue;
      return present(session, member) || session.voiceExits.has(member);
    }
    return false;
  }

  /**
   * Remove `identity` from `room` unless it may be there (mayBeInVoice).
   * Only for rooms whose session is loaded here, and not in the first
   * `voiceStartupGrace` after start: during a deploy another task holds
   * the sessions, and after a restart members are still coming back, so
   * acting then would end everyone's voice. Voice enforcement assumes one
   * server task per session (server/README.md, "Voice").
   */
  function checkVoiceParticipant(room, identity, why) {
    if (now() - startedAt < voiceStartupGrace) {
      logger.debug("voice check skipped: starting up", { session: room });
      return;
    }
    const session = live.get(room);
    if (!session) {
      logger.debug("voice check skipped: session not loaded here", {
        session: room,
      });
      return;
    }
    if (!mayBeInVoice(session, identity)) {
      removeFromVoice(room, identity, why);
    }
  }

  /**
   * One sweep: check the participants of every voice room whose session is
   * loaded here. Failures are logged.
   */
  async function sweepRooms() {
    let rooms;
    try {
      rooms = await voice.listRooms();
    } catch (error) {
      logger.warn("listing voice rooms failed", { error });
      return;
    }
    await Promise.all(
      rooms
        .filter((room) => live.has(room))
        .map(async (room) => {
          try {
            for (const p of await voice.listParticipants(room)) {
              checkVoiceParticipant(room, p.identity, "swept");
              checkCamera(room, p.identity, p, "swept");
            }
          } catch (error) {
            logger.warn("listing voice participants failed", {
              session: room,
              error,
            });
          }
        }),
    );
  }

  /**
   * `member`'s last socket closed: unless one is back within `voiceGrace`,
   * take them out of the voice room too (LiveKit would otherwise keep them
   * in, refreshing their token).
   */
  function scheduleVoiceExit(session, member) {
    if (!voice || closed) return;
    cancelVoiceExit(session, member);
    const timer = timers.setTimeout(
      timerBody("voice exit", session, () => {
        session.voiceExits.delete(member);
        if (live.get(session.id) !== session) return;
        if (present(session, member)) return;
        const identity = voiceIdentity(session.state, member);
        if (identity) removeFromVoice(session.id, identity, "disconnected");
      }),
      voiceGrace,
    );
    timer?.unref?.();
    session.voiceExits.set(member, timer);
  }

  function cancelVoiceExit(session, member) {
    const timer = session.voiceExits.get(member);
    if (timer === undefined) return;
    timers.clearTimeout(timer);
    session.voiceExits.delete(member);
  }

  /**
   * A token for the socket's member to join the session's voice room. A
   * spectator without a listener id gets a new random one first; everyone
   * receives the views with it before the token is sent.
   */
  async function voiceToken(ws, { id }) {
    const refuse = (error) =>
      send(ws, { t: "voiceToken", id, ok: false, error });
    if (!voice) return refuse("voice_disabled");
    const session = ws.memberId && live.get(ws.session);
    const member = session && session.state.members[ws.memberId];
    if (!member) return refuse("not_joined");
    if (
      member.kind === "spectator" &&
      voiceIdentity(session.state, member.id) === null
    ) {
      const result = changeAndPublish(session, SYSTEM, {
        type: "assignListener",
        member: member.id,
        listener: `listener:${crypto.randomBytes(12).toString("base64url")}`,
      });
      if (!result.ok) return refuse("unavailable");
    }
    const identity = voiceIdentity(session.state, member.id);
    const canPublish = member.kind !== "spectator";
    let token;
    try {
      token = await voice.mintToken({
        room: session.id,
        identity,
        canPublish,
        canPublishVideo: mayPublishCamera(session.state, member.id),
      });
    } catch (error) {
      logger.error("minting a voice token failed", {
        session: session.id,
        error,
      });
      return refuse("unavailable");
    }
    send(ws, {
      t: "voiceToken",
      id,
      ok: true,
      url: voice.url,
      token,
      identity,
    });
  }

  // ------------------------------------------- no storyteller left (claims)

  /**
   * Keep the claims timer in step with who is connected, after every
   * change. With no storyteller connected, a grace timer starts; if none is
   * back when it fires, anyone in the session may claim the role
   * (openStorytellerClaims). A storyteller who is back cancels the timer
   * and closes claims. The views of a change made here go out with the
   * caller's.
   */
  function watchStorytellers(session) {
    const here = Object.values(session.state.members).some(
      (m) => m.kind === "storyteller" && m.connected,
    );
    if (here) {
      cancelGrace(session);
      if (session.state.public.claimsOpen) {
        change(session, SYSTEM, { type: "closeStorytellerClaims" });
      }
      return;
    }
    if (session.graceTimer || session.state.public.claimsOpen || closed) return;
    session.graceTimer = timers.setTimeout(
      timerBody("grace", session, () => {
        session.graceTimer = null;
        if (live.get(session.id) !== session) return;
        const result = changeAndPublish(session, SYSTEM, {
          type: "openStorytellerClaims",
        });
        if (!result.ok) return;
        logger.info("storyteller role open to claims", { session: session.id });
      }),
      storytellerGrace,
    );
    session.graceTimer?.unref?.();
  }

  function cancelGrace(session) {
    if (!session.graceTimer) return;
    timers.clearTimeout(session.graceTimer);
    session.graceTimer = null;
  }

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
    if (!writableSocket(ws)) return;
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
    if (live.get(session.id) !== session || !session.sockets.has(ws)) return;
    guarded("message", "sending a held-back view failed", {}, () =>
      sendView(ws, session),
    );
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
            cancelTick(session);
          }
          break;
        case "gameEnded":
          // the whole game, every character included: it goes to history and
          // to no client, ever
          recordHistory(session, effect);
          break;
        case "storytellerChanged":
          // everyone sees it in the view (public.storytellerNotice)
          logger.info("storyteller changed", {
            session: session.id,
            kind: effect.kind,
          });
          break;
        case "analytics":
          // the browser that acted reports it, timing phases on its own clock
          if (origin) send(origin, { t: "effect", effect });
          break;
        case "conversationsChanged":
          // where everyone is, spectators included: for the voice layer to
          // recompute who hears whom (#38), and to no client, ever
          break;
        case "chatMessage":
        case "chatMessageRemoved":
          // private threads and spectators' messages: history only (clients
          // get messages through their views), never forwarded
          recordChat(session, effect);
          break;
        default:
          break;
      }
    }
  }

  /**
   * Settles once `session`'s row is in the store, which history refers to:
   * at once unless it is new and its first write is pending.
   */
  function stored(session) {
    return session.persisted ? undefined : session.saving;
  }

  /**
   * Record a chat message, or its removal, in history ("track everything,
   * don't surface": ADR 0002), in order, once the session's row is stored.
   * A failure is logged; the message stays in the live game.
   */
  function recordChat(session, effect) {
    const write =
      effect.type === "chatMessage"
        ? history?.chatMessage
        : history?.chatMessageRemoved;
    if (!write) return; // memory mode: no database
    const record = { ...effect };
    delete record.type;
    session.recording = Promise.all([stored(session), session.recording])
      .then(() => write.call(history, session.id, record))
      .catch((error) => {
        count.chatFailed?.();
        logger.error("recording a chat message failed", {
          session: session.id,
          kind: effect.type,
          error,
        });
      });
  }

  /**
   * Whether `member` may send another chat message now: a token bucket per
   * member and session, shared by all their sockets.
   */
  function chatAllowed(session, member) {
    if (!session.chatBuckets.has(member)) {
      session.chatBuckets.set(member, createTokenBucket(chatRateLimit, now));
    }
    return session.chatBuckets.get(member).take();
  }

  /**
   * Write a finished game to history, once the session's row is stored
   * (history refers to it). A failure is logged and counted; the
   * live game carries on, and the next gameEnded is a new attempt.
   */
  function recordHistory(session, effect) {
    if (!history) {
      logger.debug("game history not recorded: no database", {
        session: session.id,
        game: effect.gameNumber,
      });
      return;
    }
    const record = { ...effect };
    delete record.type;
    session.recording = Promise.all([stored(session), session.recording])
      .then(() => history.write(session.id, record))
      .then(
        ({ written }) => {
          if (written) count.historyWritten?.();
          logger.info(
            written ? "game history written" : "game history already written",
            { session: session.id, game: record.gameNumber },
          );
        },
        (error) => {
          count.historyFailed?.();
          logger.error("writing game history failed", {
            session: session.id,
            game: record.gameNumber,
            error,
          });
        },
      );
  }

  /** The server-side vote clock: one pending tick per session. */
  function scheduleTick(session, afterMs) {
    cancelTick(session);
    if (closed) return;
    session.voteTimer = timers.setTimeout(
      timerBody(
        "vote",
        session,
        () => {
          session.voteTimer = null;
          if (live.get(session.id) !== session) return;
          changeAndPublish(session, SYSTEM, { type: "tickVote" });
        },
        // no further ticks: the storyteller can still pause, resume or end
        // the vote
        () => cancelTick(session),
      ),
      afterMs,
    );
  }

  function cancelTick(session) {
    if (session.voteTimer === null) return;
    timers.clearTimeout(session.voteTimer);
    session.voteTimer = null;
  }

  // ------------------------------------------------------------- messages

  async function join(ws, { as }) {
    if (ws.memberId || ws.joining) {
      return fail(ws, ERROR_CODES.ALREADY_JOINED, "Already joined");
    }
    // who joins is the socket's account, never something the client says
    const id = ws.account.id;
    ws.joining = true;
    let session;
    let endedAt;
    try {
      session = await open(ws.session);
      // closed for good (#145): not a name to start a new game under
      if (!session) endedAt = await store.endedAt(ws.session);
    } catch (error) {
      logger.error("loading session failed", { session: ws.session, error });
      ws.close(1011, "Session store unavailable");
      return;
    }
    ws.joining = false;
    if (ws.readyState !== WebSocket.OPEN || closed) return;
    // created meanwhile by another join that was waiting too (a double
    // click, a second tab, a reconnect during creation): join that one
    // (#155)
    if (!session && live.has(ws.session)) {
      session = live.get(ws.session);
      endedAt = undefined;
    }

    let created = false;
    if (!session && endedAt !== undefined) {
      logger.info("rejected join: session ended", { session: ws.session });
      return fail(
        ws,
        ERROR_CODES.SESSION_ENDED,
        "This session has ended.",
        CLOSE_CODES.SESSION_ENDED,
      );
    }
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

    // a new spectator, once the session has as many as it allows (#158)
    if (
      as === "spectator" &&
      !existing &&
      Object.values(session.state.members).filter((m) => m.kind === "spectator")
        .length >= maxSpectators
    ) {
      logger.info("rejected spectator join: session full", {
        session: session.id,
      });
      return fail(
        ws,
        ERROR_CODES.SESSION_FULL,
        "This game has as many spectators as it can take.",
        CLOSE_CODES.SESSION_FULL,
      );
    }

    // the name and avatar as they are now (the upgrade's, or a change since)
    const name = memberName(ws.account.displayName);
    const avatar = ws.account.avatar;
    // published together once the welcome is out
    let changed = false;
    const effects = [];
    const joinChange = (command) => {
      const result = change(session, SYSTEM, command);
      if (!result.ok) return;
      changed = true;
      effects.push(...result.effects);
    };
    if (!existing) {
      joinChange({ type: "addMember", member: { id, kind: as, name, avatar } });
    } else {
      if (!existing.connected) {
        joinChange({ type: "setConnected", member: id, connected: true });
      }
      // renamed while this session wasn't loaded: correct it now
      if (existing.name !== name) {
        joinChange({ type: "setMemberName", member: id, name });
      }
      if (!sameAvatar(existing.avatar, avatar)) {
        joinChange({ type: "setMemberAvatar", member: id, avatar });
      }
    }
    ws.memberId = id;
    session.sockets.add(ws);
    cancelVoiceExit(session, id);
    session.emptySince = null;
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
      voice: !!voice,
    });
    if (changed) publish(session, effects);
    else sendView(ws, session);
  }

  function command(ws, { id, command }) {
    if (!ws.memberId) {
      return fail(ws, ERROR_CODES.NOT_JOINED, "Join before sending commands");
    }
    const session = live.get(ws.session);
    // chat has its own, tighter limit per member: every attempt counts
    if (command.type === "sendMessage" && !chatAllowed(session, ws.memberId)) {
      count.rejected();
      logger.info("chat rate limited", { session: session.id });
      return send(ws, {
        t: "result",
        id,
        ok: false,
        error: CHAT_RATE_LIMITED,
      });
    }
    // every command is applied as the authenticated member (#1)
    const result = changeAndPublish(
      session,
      { kind: "member", id: ws.memberId },
      command,
      ws,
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
      send(ws, { t: "result", id, ok: true });
    } else {
      count.rejected();
      send(ws, { t: "result", id, ok: false, error: result.error });
    }
  }

  /** Handle one text message (message() catches what this throws). */
  function handleMessage(ws, text) {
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
        return join(ws, message).catch((error) =>
          crashed(ws, "join failed", error),
        );
      case "command":
        return command(ws, message);
      case "ping":
        return send(ws, { t: "pong" });
      case "voiceToken":
        return voiceToken(ws, message);
    }
  }

  /** A socket closed (disconnect() has unindexed it already). */
  function disconnected(ws) {
    // shutting down: close() has written everyone disconnected already, once
    // per session, rather than twice per member here (#155)
    if (closed) return;
    const session = live.get(ws.session);
    if (!ws.memberId || !session || !session.sockets.delete(ws)) {
      // a socket that never joined was someone connected too
      if (session && session.emptySince !== null) markEmpty(session);
      // a socket that never finished joining (it may have cancelled the
      // voice exit timer): start it again if they're gone
      const member = ws.account?.id;
      if (
        session &&
        member &&
        Object.hasOwn(session.state.members, member) &&
        !present(session, member) &&
        !session.voiceExits.has(member)
      ) {
        scheduleVoiceExit(session, member);
      }
      return;
    }
    const stillHere = [...session.sockets].some(
      (other) => other.memberId === ws.memberId,
    );
    if (!stillHere) {
      const result = change(session, SYSTEM, {
        type: "setConnected",
        member: ws.memberId,
        connected: false,
      });
      // a bug here mustn't stop the bookkeeping below (voice exit, empty)
      if (result.ok) {
        guarded(
          "disconnect",
          "handling a disconnect failed",
          { session: session.id },
          () => publish(session, result.effects),
        );
      }
      scheduleVoiceExit(session, ws.memberId);
    }
    logger.info("left", { session: session.id });
    markEmpty(session);
  }

  /** One sweepSessions(): see there. */
  async function sweepStoredSessions() {
    for (const session of [...live.values()]) {
      if (due(session.id, session.emptySince)) closeSession(session);
    }
    let stored = [];
    try {
      stored = await store.list();
    } catch (error) {
      logger.error("listing sessions failed", { error });
    }
    for (const { id, version, emptySince } of stored) {
      if (closed || live.has(id) || loading.has(id) || ending.has(id)) {
        continue;
      }
      const since = emptySince ?? startedAt;
      if (due(id, since)) end(id, version, since);
    }
    await Promise.all(ending.values());
  }

  /**
   * The last write of a session on shutdown (close): everyone connected is
   * marked disconnected and it is empty from now, in one write. Nothing to
   * write if nobody was connected.
   */
  function writeLast(session) {
    const connected = Object.values(session.state.members).filter(
      (m) => m.connected,
    );
    if (!connected.length && session.emptySince !== null) return;
    let { state } = session;
    for (const member of connected) {
      const result = apply(state, SYSTEM, {
        type: "setConnected",
        member: member.id,
        connected: false,
      });
      if (result.ok) state = result.state;
    }
    session.state = state;
    session.emptySince = now();
    write(session);
    hurry(session);
  }

  return {
    /** Number of sessions held in memory. */
    get size() {
      return live.size;
    },

    /**
     * A socket connected to /v2/<sessionId>, authenticated as `auth`
     * (`{ account: { id, displayName }, sessionKey }`).
     */
    connection(ws, sessionId, auth) {
      // tabs and devices of one account: past the cap, refused as rate
      // limited, which the client retries after a wait (#158)
      if ((byAccount.get(auth.account.id)?.size ?? 0) >= socketsPerAccount) {
        ws.refused = true;
        count.refusedSockets?.();
        logger.warn("too many sockets for one account", {
          session: sessionId,
        });
        ws.close(CLOSE_CODES.RATE_LIMITED, "Too many connections");
        return;
      }
      ws.session = sessionId;
      ws.account = {
        id: auth.account.id,
        displayName: auth.account.displayName,
        avatar: memberAvatar(auth.account.avatar),
      };
      ws.sessionKey = auth.sessionKey;
      index(byAccount, ws.account.id, ws);
      index(bySession, sessionId, ws);
      // coming back: don't take them out of voice while this joins
      const session = live.get(sessionId);
      if (session) cancelVoiceExit(session, ws.account.id);
      index(byAuthSession, ws.sessionKey, ws);
      if (revoked.has(ws.sessionKey)) {
        fail(ws, ERROR_CODES.SIGNED_OUT, "Signed out", CLOSE_CODES.SIGNED_OUT);
      }
    },

    /**
     * An account's display name changed (PATCH /api/me): rename its member
     * in every live session it is in, so everyone sees it at once. Sessions
     * that aren't loaded are corrected when the account next joins.
     */
    renameAccount({ id, displayName }) {
      for (const ws of byAccount.get(id) ?? [])
        ws.account.displayName = displayName;
      const name = memberName(displayName);
      for (const session of live.values()) {
        const member = session.state.members[id];
        if (!member || member.name === name) continue;
        accountEvent(session, () =>
          changeAndPublish(session, SYSTEM, {
            type: "setMemberName",
            member: id,
            name,
          }),
        );
      }
    },

    /**
     * An account's avatar changed (#150, /api/me/avatar): show the new one
     * in every live session it is in, at once, day or night. Sessions that
     * aren't loaded are corrected when the account next joins.
     */
    setAccountAvatar({ id, avatar }) {
      const next = memberAvatar(avatar);
      for (const ws of byAccount.get(id) ?? []) ws.account.avatar = next;
      for (const session of live.values()) {
        const member = session.state.members[id];
        if (!member || sameAvatar(member.avatar, next)) continue;
        accountEvent(session, () =>
          changeAndPublish(session, SYSTEM, {
            type: "setMemberAvatar",
            member: id,
            avatar: next,
          }),
        );
      }
    },

    /**
     * These auth sessions ended (logout, or a password change elsewhere):
     * close their sockets with 4002. Their members stay in the games,
     * disconnected, as when a tab closes.
     */
    revokeSessions(keys, reason = "Signed out") {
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
      // signed out: out of voice at once, wherever this was their last
      // socket (LiveKit would keep them in, refreshing their token)
      const done = new Set();
      for (const ws of closing) {
        const session = live.get(ws.session);
        const key = `${ws.session}\n${ws.memberId}`;
        if (!session || !ws.memberId || done.has(key)) continue;
        done.add(key);
        if (present(session, ws.memberId, closing)) continue;
        cancelVoiceExit(session, ws.memberId);
        const identity = voiceIdentity(session.state, ws.memberId);
        if (identity) removeFromVoice(session.id, identity, "signed out");
      }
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

    /**
     * An account was deleted (ADR 0002 section 7): close its sockets at
     * once with 4006 account_deleted (the client goes back to the offline
     * grimoire) and remove its member, as `system`, from every live session
     * it is in. Their seat stays, empty. `stored` names sessions in the
     * store that have the member but may not be loaded; they are loaded
     * first. Safe to call twice.
     */
    async removeAccount(id, stored = []) {
      for (const ws of byAccount.get(id) ?? []) {
        fail(
          ws,
          ERROR_CODES.ACCOUNT_DELETED,
          "Account deleted",
          CLOSE_CODES.ACCOUNT_DELETED,
        );
      }
      const sessions = new Set(live.values());
      for (const name of stored) {
        try {
          const session = await open(name);
          if (session) sessions.add(session);
        } catch (error) {
          logger.error("loading session failed", { session: name, error });
        }
      }
      for (const session of sessions) {
        if (!Object.hasOwn(session.state.members, id)) continue;
        accountEvent(session, () => {
          changeAndPublish(session, SYSTEM, {
            type: "removeMember",
            member: id,
          });
          logger.info("removed a deleted account", { session: session.id });
        });
      }
    },

    /**
     * One text message from a socket (already rate-limited by the caller).
     * Never throws or rejects: a bug closes this socket with 1011 (#154).
     */
    message(ws, text) {
      if (ws.refused) return undefined;
      let handled;
      try {
        handled = handleMessage(ws, text);
      } catch (error) {
        return crashed(ws, "handling a message failed", error);
      }
      return handled instanceof Promise
        ? handled.catch((error) =>
            crashed(ws, "handling a message failed", error),
          )
        : handled;
    },

    /** A socket closed: mark its member disconnected, keep them in the game. */
    disconnect(ws) {
      if (ws.refused) return;
      if (ws.account) unindex(byAccount, ws.account.id, ws);
      if (ws.sessionKey) unindex(byAuthSession, ws.sessionKey, ws);
      if (ws.session !== undefined) unindex(bySession, ws.session, ws);
      guarded(
        "disconnect",
        "handling a disconnect failed",
        { session: ws.session },
        () => disconnected(ws),
      );
    },

    /**
     * LiveKit says `identity` joined room `room` (its participant_joined
     * webhook): remove them unless they may be there (mayBeInVoice), e.g.
     * a modified client rejoining with a token it kept after a removal.
     */
    voiceParticipantJoined(room, identity, camera = null) {
      if (!voice || typeof room !== "string" || typeof identity !== "string") {
        return;
      }
      guarded(
        "voice",
        "checking a voice participant failed",
        { session: room },
        () => {
          checkVoiceParticipant(room, identity, "not allowed in");
          // a token minted before the game changed (#129): its camera grant
          if (camera) checkCamera(room, identity, camera, "joined");
        },
      );
    },

    /**
     * LiveKit says `identity` published a track (its track_published
     * webhook): a camera published while the game doesn't allow it (a
     * modified client, or a grant change that hasn't landed) loses the
     * camera grant, which unpublishes it (#129).
     */
    voiceTrackPublished(room, identity, { camera }) {
      if (!voice || typeof room !== "string" || typeof identity !== "string") {
        return;
      }
      if (!camera) return;
      guarded(
        "voice",
        "checking a published camera failed",
        { session: room },
        () => checkCamera(room, identity, { camera: true }, "published"),
      );
    },

    /**
     * The backstop for missed webhooks: list the participants of every
     * voice room whose session is loaded here and remove whoever may not
     * be there. Nothing in the startup grace; one sweep at a time (a
     * call while one runs returns at once).
     */
    async sweepVoice() {
      if (!voice || closed || sweeping) return;
      if (now() - startedAt < voiceStartupGrace) return;
      sweeping = true;
      try {
        await sweepRooms();
      } finally {
        sweeping = false;
      }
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
      if (closed || sessionSweep) return Promise.resolve();
      if (now() - startedAt < startupGrace) return Promise.resolve();
      sessionSweep = sweepStoredSessions().finally(() => {
        sessionSweep = null;
      });
      return sessionSweep;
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
      for (const session of live.values()) {
        cancelTick(session);
        cancelGrace(session);
        timers.clearTimeout(session.pruneTimer);
        for (const member of [...session.voiceExits.keys()]) {
          cancelVoiceExit(session, member);
        }
        guarded(
          "shutdown",
          "writing a session on shutdown failed",
          {
            session: session.id,
          },
          () => writeLast(session),
        );
      }
    },

    /**
     * Resolves once every pending store write has finished, sessions being
     * closed and a sweep included, and nothing new started meanwhile (for
     * shutdown and tests).
     */
    async flush() {
      let pending = [];
      for (;;) {
        for (const session of live.values()) hurry(session);
        const current = [
          ...[...live.values()].flatMap((s) => [s.saving, s.recording]),
          ...ending.values(),
          ...(sessionSweep ? [sessionSweep] : []),
        ];
        const same =
          current.length === pending.length &&
          current.every((p, i) => p === pending[i]);
        if (same) return;
        pending = current;
        await Promise.all(pending);
      }
    },
  };
}

module.exports = { createHub, CHAT_RATE_LIMITED };
