// A minimal structured logger: one JSON object per line, with levels.
//
// Privacy rule for callers: never log message payloads (they contain secret
// role assignments) or client IP addresses.

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: Infinity };

/**
 * @param {object} [options]
 * @param {"debug"|"info"|"warn"|"error"|"silent"} [options.level="info"]
 * @param {{write: (line: string) => void}} [options.stream=process.stdout]
 * @returns {{debug, info, warn, error}} each (msg, fields?) => void
 */
function createLogger({ level = "info", stream = process.stdout } = {}) {
  if (!Object.hasOwn(LEVELS, level)) {
    throw new Error(
      `Unknown log level "${level}", expected one of ${Object.keys(LEVELS).join(
        ", ",
      )}`,
    );
  }
  const threshold = LEVELS[level];
  const logger = {};
  for (const name of ["debug", "info", "warn", "error"]) {
    logger[name] = (msg, fields = {}) => {
      if (LEVELS[name] < threshold) return;
      const record = { time: new Date().toISOString(), level: name, msg };
      for (const [key, value] of Object.entries(fields)) {
        record[key] =
          value instanceof Error
            ? { name: value.name, message: value.message }
            : value;
      }
      stream.write(JSON.stringify(record) + "\n");
    };
  }
  return logger;
}

module.exports = { createLogger, LEVELS };
