// Last-resort handlers for errors nothing else caught (#154). The hub
// catches bugs in the message path and its timers itself (server/v2.js);
// these only make sure whatever slips past is logged, with its stack, as
// one JSON line before anything else happens.
//
// - An uncaught exception leaves the process in an unknown state: log it
//   and exit(1). ECS starts a new task, and live sessions, written through
//   to the store after every change, resume there.
// - An unhandled rejection is a promise somebody forgot to catch, not a
//   half-run synchronous handler: log it and keep serving every other game.

/** An error as log fields: its name, message and stack. */
function describe(error) {
  if (error instanceof Error) {
    return { name: error.name, message: error.message, stack: error.stack };
  }
  return { message: String(error) };
}

/**
 * @param {object} options
 * @param {{error: Function}} options.logger
 * @param {NodeJS.Process | import("events").EventEmitter} [options.proc]
 * @param {(code: number) => void} [options.exit]
 * @returns {() => void} removes the handlers
 */
function installCrashHandlers({
  logger,
  proc = process,
  exit = (code) => process.exit(code),
}) {
  const onException = (error) => {
    try {
      logger.error("uncaught exception", { error: describe(error) });
    } finally {
      exit(1);
    }
  };
  const onRejection = (reason) => {
    logger.error("unhandled rejection", { error: describe(reason) });
  };
  proc.on("uncaughtException", onException);
  proc.on("unhandledRejection", onRejection);
  return () => {
    proc.off("uncaughtException", onException);
    proc.off("unhandledRejection", onRejection);
  };
}

module.exports = { installCrashHandlers };
