// The hub's game sessions: those held in memory (`live`), loading, being
// created or being ended, and their lifecycle: created in the SessionStore
// (a name that ended can be hosted again, #281), loaded from it, written
// through to it after every change (coalesced, #157), closed once nobody
// has been connected for the TTL (#145), and written once more on
// shutdown (#155).
const { apply, normalizeState } = require("../../engine/index.ts");

/**
 * How long a session write waits for more changes to write with it (#157):
 * at most 4 writes a second per session, however busy it is. A crash loses
 * at most this much; a shutdown or deploy flushes first.
 */
const PERSIST_DELAY = 250;

/**
 * A failed session write is logged at most once per this long (#258): during
 * a database outage every change fails, and a line each floods the logs. The
 * failures in between are counted (session_write_failures counts them all)
 * and summarised in the next line.
 */
const FAILURE_LOG_INTERVAL = 60 * 1000;

const SYSTEM = { kind: "system" };

/**
 * @param {object} options
 * @param {import("../sessions").SessionStore} options.store
 * @param {object} options.logger
 * @param {object} options.count
 * @param {() => number} options.now
 * @param {number} options.startedAt when this server started
 * @param {number} options.sessionTtl see sweep
 * @param {number} options.startupGrace see due
 * @param {number} [options.persistDelay] see write
 * @param {number} [options.failureLogMs] ms between logged write failures
 *   (the others are summarised, #258)
 * @param {() => boolean} options.isClosed has the hub closed (close())?
 * @param {(id: string) => boolean} options.connected has session `id` any
 *   open socket?
 * @param {(session: object) => void} options.onLoad a stored session was
 *   just loaded (nobody is connected to it yet)
 * @param {(session: object) => void} options.onClose a session is closing:
 *   stop its timers
 * @param {(id: string) => void} options.onEnded session `id` has ended in
 *   the store
 * @param {(session: object) => void} [options.onReplaced] `session`, held
 *   here with clients connected, was ended elsewhere and its name hosted
 *   again (#281): it is out of memory, and its clients are to leave
 */
function createSessions({
  store,
  logger,
  count,
  now,
  startedAt,
  sessionTtl,
  startupGrace,
  persistDelay = PERSIST_DELAY,
  failureLogMs = FAILURE_LOG_INTERVAL,
  isClosed,
  connected,
  onLoad,
  onClose,
  onEnded,
  onReplaced = () => {},
}) {
  /**
   * session id -> { id, state, version, sockets, voteTimer, graceTimer,
   * emptySince, saving }. `version` is the store version of the last write.
   */
  const live = new Map();
  const loading = new Map();
  /** session id -> the promise of its creation (create) */
  const creating = new Map();
  /** session id -> the promise of its closing (closeSession, end) */
  const ending = new Map();
  /** The session sweep running now (sweep), if any. */
  let sessionSweep = null;

  /**
   * A session held here: `key` is its incarnation in the store (#281), the
   * one its writes and its end may touch.
   */
  function newSession(id, state, version, key) {
    // two would split the game (and collide on `version`): callers check
    if (live.has(id)) throw new Error("session already live");
    const session = {
      id,
      key,
      state,
      version,
      sockets: new Set(),
      voteTimer: null,
      pickTimer: null,
      graceTimer: null,
      /** since when nobody has been connected; null while anyone is */
      emptySince: null,
      /** settles once the state as of now is written (write) */
      saving: Promise.resolve(),
      /** a write is queued that hasn't read the state yet (write) */
      queued: false,
      /** the queued write is to skip its wait (hurry) */
      hurried: false,
      /** ends the queued write's wait at once, while it waits */
      wake: null,
      recording: Promise.resolve(),
      /** member -> timer that removes them from voice (voiceEnforcer) */
      voiceExits: new Map(),
      /** member -> their chat token bucket (protocol's chatAllowed) */
      chatBuckets: new Map(),
    };
    live.set(id, session);
    return session;
  }

  /** The live session, loading it from the store if needed; undefined if none. */
  function open(id) {
    if (live.has(id)) return Promise.resolve(live.get(id));
    // closing or being created now: wait, then look again
    if (ending.has(id)) return ending.get(id).then(() => open(id));
    if (creating.has(id)) {
      return creating.get(id).then(
        () => open(id),
        () => open(id),
      );
    }
    if (!loading.has(id)) {
      const promise = store.get(id).then(
        (record) => {
          loading.delete(id);
          if (live.has(id) || !record) return live.get(id);
          // saved by an older engine: fill in the fields added since
          const state = normalizeState(record.state);
          const session = newSession(id, state, record.version, record.key);
          // stored while someone was connected (the server stopped without
          // closing its sockets): nobody has been since this server started
          session.emptySince = record.emptySince ?? startedAt;
          onLoad(session);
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
   * Start a new session `id` with `state` in the store: one nobody is
   * connected to yet (the creator joins it next). The store does it
   * atomically, so of two server tasks creating the same name at once only
   * one does, and a name that ended is cleared (#281); a name stored
   * already (live, here or on another task) is never replaced. One at a
   * time per name here, after any load or close of it. Resolves to the new
   * session, or undefined if it exists already (open() it instead).
   */
  async function create(id, state) {
    for (;;) {
      const pending = creating.get(id) ?? loading.get(id) ?? ending.get(id);
      if (!pending) break;
      await pending.catch(() => {});
    }
    if (live.has(id)) return undefined;
    // stored as connected to: its storyteller is joining. Here it counts
    // as empty until they have, so it closes if they never do
    const record = { state, version: 1, emptySince: null };
    const promise = store.create(id, record).then((key) => {
      // taken meanwhile, elsewhere, or loaded here (it is ours, then)
      if (key === undefined || live.has(id)) return undefined;
      const session = newSession(id, state, record.version, key);
      session.emptySince = now();
      return session;
    });
    const done = promise.finally(() => creating.delete(id));
    creating.set(id, done);
    return done;
  }

  /**
   * May `session` still change and be written? Not once it has closed (a
   * write would bring its stored row back) or the hub has (its last state
   * is written by close(), before the server closes its sockets) (#155).
   */
  function writable(session) {
    return !isClosed() && live.get(session.id) === session;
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
    session.saving = session.saving
      .then(() => pause(session))
      .then(() => {
        session.queued = false;
        session.hurried = false;
        const record = {
          state: session.state,
          emptySince: session.emptySince,
          version: session.version,
          key: session.key,
        };
        return store.set(session.id, record).then(
          () => {
            count.sessionWritten?.();
            logRecovery();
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

  /** When a write failure was last logged, and how many were not since. */
  let failureLoggedAt = -Infinity;
  let failuresSuppressed = 0;

  /** Log a failed write: the first, then one line per `failureLogMs` (#258). */
  function logWriteFailure(session, error) {
    const at = now();
    if (at - failureLoggedAt < failureLogMs) {
      failuresSuppressed += 1;
      return;
    }
    failureLoggedAt = at;
    const suppressed = failuresSuppressed;
    failuresSuppressed = 0;
    logger.error("saving session failed", {
      session: session.id,
      error,
      ...(suppressed ? { suppressed } : {}),
    });
  }

  /** A write succeeded: say how many failures were left unlogged, if any. */
  function logRecovery() {
    if (!failuresSuppressed) return;
    logger.info("saving sessions works again", {
      suppressed: failuresSuppressed,
    });
    failuresSuppressed = 0;
    failureLoggedAt = -Infinity;
  }

  function writeFailed(session, record, error) {
    if (error.code === "version_conflict") {
      // another server task wrote a newer state: during a deploy, the old
      // task still finishing. While the clients are connected here, ours is
      // what they see: write it over theirs (#155). The latest write here
      // does it; a write queued behind it would anyway. (Or this session
      // was ended elsewhere: adopt() sees that and leaves it.)
      if (holding(session) && record.version === session.version) {
        return adopt(session);
      }
      logger.warn("stale session write rejected", {
        session: session.id,
        version: record.version,
      });
    } else {
      count.sessionWriteFailed?.();
      logWriteFailure(session, error);
    }
    return undefined;
  }

  /**
   * Take the stored version of `session` as ours and write our state over
   * it (see write). Not if it was ended meanwhile: that would bring it back,
   * or take over the game hosted under its name since (#281).
   */
  async function adopt(session) {
    const stored = await store.get(session.id);
    if (!holding(session)) return;
    if (!stored) return restore(session);
    if (stored.key !== session.key) return replaced(session);
    logger.warn("session written elsewhere: keeping ours", {
      session: session.id,
      ours: session.version,
      theirs: stored.version,
    });
    session.version = Math.max(session.version, stored.version);
    write(session);
  }

  /**
   * `session`'s row is gone while its clients are connected here: another
   * server task ended it (a sweep during a deploy's overlap). Ours is the
   * game they are in, so store it again, as a new row (#281): the same
   * game, under a new key. Unless its name was hosted again meanwhile:
   * then that game is the name's, and ours has ended.
   */
  async function restore(session) {
    const record = {
      state: session.state,
      emptySince: session.emptySince,
      version: session.version,
    };
    let key;
    try {
      key = await store.create(session.id, record);
    } catch (error) {
      count.sessionWriteFailed?.();
      logWriteFailure(session, error);
      return;
    }
    if (!holding(session)) return;
    if (key === undefined) return replaced(session);
    logger.warn("session ended elsewhere: stored again", {
      session: session.id,
    });
    session.key = key;
    // changed since `record`: write those changes under the new key
    if (session.version > record.version) write(session);
  }

  /**
   * `session`, held here, was ended elsewhere and its name hosted again
   * (#281): the name is the new game's. Ours leaves memory unwritten, and
   * its clients are told it has ended.
   */
  function replaced(session) {
    if (!writable(session)) return;
    logger.warn("session ended elsewhere: hosted again", {
      session: session.id,
    });
    live.delete(session.id);
    onClose(session);
    onReplaced(session);
  }

  // ------------------------------------------------------ closing (#145)

  /**
   * Has nobody been connected to session `id` for `sessionTtl`, counting
   * from `emptySince`? Never within `startupGrace` of this server's start:
   * after a restart, clients are still reconnecting.
   */
  function due(id, emptySince, t = now()) {
    if (emptySince === null || connected(id)) return false;
    if (t - startedAt < startupGrace) return false;
    return t - emptySince >= sessionTtl;
  }

  /**
   * End session `id`, incarnation `key`, in the store (removed, its name
   * remembered as ended) once `before` has settled, then tell onEnded
   * (which deletes its voice room). Not if it was written since its
   * `version`, or is another incarnation: the name was hosted again (#281).
   * Joins wait until it is done (open). Failures are logged, and the next
   * sweep tries again from the store.
   */
  function end(id, key, version, emptySince, before = Promise.resolve()) {
    const done = before
      .then(() => store.end(id, { version, at: now(), key }))
      .then(
        (ended) => {
          if (!ended) {
            // written since (another server task holds it), or hosted
            // again: not closed
            logger.warn("session not closed: written elsewhere", {
              session: id,
            });
            return;
          }
          logger.info("session closed", {
            session: id,
            emptyMs: now() - emptySince,
          });
          onEnded(id);
        },
        (error) =>
          logger.error("closing session failed", { session: id, error }),
      )
      .finally(() => ending.delete(id));
    ending.set(id, done);
    return done;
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
    onClose(session);
    hurry(session);
    return end(
      session.id,
      session.key,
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
    if (connected(session.id)) return;
    session.emptySince = now();
    persist(session);
  }

  /** One sweep(): see there. */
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
    for (const { id, key, version, emptySince, updatedAt } of stored) {
      if (
        isClosed() ||
        live.has(id) ||
        loading.has(id) ||
        creating.has(id) ||
        ending.has(id)
      ) {
        continue;
      }
      // stored as connected to: by a crashed server (counted from this
      // one's start), or by another server task that holds it now (a
      // deploy's overlap, or a game just hosted there): counted from its
      // last write too, so a game held elsewhere isn't ended under it
      const since = emptySince ?? Math.max(startedAt, updatedAt ?? -Infinity);
      if (due(id, since)) end(id, key, version, since);
    }
    await Promise.all(ending.values());
  }

  /**
   * The last write of a session on shutdown: everyone connected is marked
   * disconnected and it is empty from now, in one write. Nothing to write
   * if nobody was connected.
   */
  function writeLast(session) {
    const members = Object.values(session.state.members).filter(
      (m) => m.connected,
    );
    if (!members.length && session.emptySince !== null) return;
    let { state } = session;
    for (const member of members) {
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
    live,
    open,
    create,
    writable,
    persist,
    markEmpty,
    writeLast,

    /** The live session `id`, if it is held here. */
    get(id) {
      return live.get(id);
    },

    /** Is `session` still the live one (not closed meanwhile)? */
    current(session) {
      return live.get(session.id) === session;
    },

    /**
     * Close every session nobody has been connected to for `sessionTtl`
     * (#145): those held here, and those only in the store (left behind by
     * a restart nobody came back to; one stored while someone was
     * connected counts from this server's start). Nothing in the first
     * `startupGrace` after start; one sweep at a time. Resolves once the
     * store has ended them.
     */
    sweep() {
      if (isClosed() || sessionSweep) return Promise.resolve();
      if (now() - startedAt < startupGrace) return Promise.resolve();
      sessionSweep = sweepStoredSessions().finally(() => {
        sessionSweep = null;
      });
      return sessionSweep;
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
          ...[...creating.values()].map((p) => p.catch(() => {})),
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

module.exports = { createSessions, PERSIST_DELAY, SYSTEM };
