// Connecting to Postgres (ADR 0002). The server uses one pool for
// everything; the connection string comes from DATABASE_URL.
const { Pool } = require("pg");

/**
 * @param {string} connectionString a postgres:// URL
 * @param {object} [options]
 * @param {{error: Function}} [options.logger]
 * @param {number} [options.max=10] most connections at once
 * @returns {import("pg").Pool}
 */
function createPool(connectionString, { logger, max = 10 } = {}) {
  const pool = new Pool({ connectionString, max });
  // an idle client lost its connection (e.g. the database restarted); the
  // pool replaces it. Without a listener this would crash the process.
  pool.on("error", (error) => {
    logger?.error("database connection error", { error });
  });
  return pool;
}

module.exports = { createPool };
