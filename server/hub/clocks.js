// The hub's own timed changes to a session, each made as the system: the
// vote clock's and the pick vote's (#355) ticks, opening the storyteller role to claims when no
// storyteller has been connected for a while (ADR 0001 section 3), and
// dropping retired listener ids (#161).
const { SYSTEM } = require("./sessions");

/**
 * @param {object} options
 * @param {object} options.logger
 * @param {{setTimeout: Function, clearTimeout: Function}} options.timers
 * @param {() => number} options.now
 * @param {() => boolean} options.isClosed has the hub closed?
 * @param {(session: object) => boolean} options.current is `session` still
 *   the live one (not closed meanwhile)?
 * @param {Function} options.change apply a command, unpublished (the hub's)
 * @param {Function} options.changeAndPublish apply and publish (the hub's)
 * @param {Function} options.timerBody (guards.js)
 * @param {number} options.storytellerGrace ms with no storyteller
 *   connected before the role opens to claims
 * @param {number} options.listenerPruneMs the grid on which retired
 *   listener ids are dropped (schedulePrune)
 */
function createClocks({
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
}) {
  /** The server-side vote clock: one pending tick per session. */
  function scheduleTick(session, afterMs) {
    cancelTick(session);
    if (isClosed()) return;
    session.voteTimer = timers.setTimeout(
      timerBody(
        "vote",
        session,
        () => {
          session.voteTimer = null;
          if (!current(session)) return;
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

  /**
   * The pick vote's countdown (#355): one pending tick per session, like
   * the vote clock's, applying tickPick.
   */
  function schedulePickTick(session, afterMs) {
    cancelPickTick(session);
    if (isClosed()) return;
    session.pickTimer = timers.setTimeout(
      timerBody(
        "pick",
        session,
        () => {
          session.pickTimer = null;
          if (!current(session)) return;
          changeAndPublish(session, SYSTEM, { type: "tickPick" });
        },
        // no further ticks: the storyteller can still restart or close it
        () => cancelPickTick(session),
      ),
      afterMs,
    );
  }

  function cancelPickTick(session) {
    if (!session.pickTimer) return;
    timers.clearTimeout(session.pickTimer);
    session.pickTimer = null;
  }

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
    if (session.graceTimer || session.state.public.claimsOpen || isClosed()) {
      return;
    }
    session.graceTimer = timers.setTimeout(
      timerBody("grace", session, () => {
        session.graceTimer = null;
        if (!current(session)) return;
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

  /**
   * Retired listener ids (engine/voice.ts) are dropped only by
   * `pruneListeners`, in an update that does nothing else, so no id ever
   * vanishes as another appears (#161). One pending timer per session while
   * any id is retired, firing on a fixed `listenerPruneMs` grid rather than
   * a delay after the move, so its timing says less about whose id it was.
   */
  function schedulePrune(session) {
    if (session.pruneTimer || isClosed()) return;
    if (session.state.voiceListeners.every((e) => e.member !== null)) return;
    session.pruneTimer = timers.setTimeout(
      () => {
        session.pruneTimer = null;
        if (!current(session)) return;
        changeAndPublish(session, SYSTEM, { type: "pruneListeners" });
      },
      listenerPruneMs - (now() % listenerPruneMs),
    );
    session.pruneTimer?.unref?.();
  }

  return {
    scheduleTick,
    schedulePickTick,
    cancelPickTick,
    cancelTick,
    watchStorytellers,
    schedulePrune,

    /** Stop every clock of `session` (it is closing, or the hub is). */
    stop(session) {
      cancelTick(session);
      cancelPickTick(session);
      cancelGrace(session);
      timers.clearTimeout(session.pruneTimer);
      session.pruneTimer = null;
    },
  };
}

module.exports = { createClocks };
