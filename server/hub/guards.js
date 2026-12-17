// Bugs (#154): an exception anywhere in the hub (a view() that can't read a
// stored state, a socket that throws) must not take the process, and every
// other game on it, down. Entry points and timers catch it, log and count
// it (count.failed(where)), and close only the socket concerned with 1011,
// so its client reconnects, or drop the timer.

/**
 * @param {object} options
 * @param {object} options.logger
 * @param {{failed?: (where: string) => void}} options.count
 */
function createGuards({ logger, count }) {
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

  return { crashed, guarded, timerBody };
}

module.exports = { createGuards };
