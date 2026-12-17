// Connecting to Postgres (ADR 0002). The server uses one pool for
// everything; the connection string comes from DATABASE_URL.
const { Pool } = require("pg");

/**
 * How long a query may wait for a free connection, and run, before it fails
 * (#157). Without them a database that stops answering would hang every
 * request and session write behind it instead of failing them, and their
 * work would pile up in memory. Migrations lift the statement limit for
 * their own run (migrate.js).
 */
const CONNECTION_TIMEOUT = 10 * 1000;
const STATEMENT_TIMEOUT = 30 * 1000;

/**
 * @param {string} connectionString a postgres:// URL
 * @param {object} [options]
 * @param {{error: Function}} [options.logger]
 * @param {number} [options.max=10] most connections at once
 * @param {number} [options.connectionTimeout] ms to wait for a connection
 * @param {number} [options.statementTimeout] ms a statement may run
 * @returns {import("pg").Pool}
 */
function createPool(
  connectionString,
  {
    logger,
    max = 10,
    connectionTimeout = CONNECTION_TIMEOUT,
    statementTimeout = STATEMENT_TIMEOUT,
  } = {},
) {
  const pool = new Pool({
    connectionString,
    max,
    connectionTimeoutMillis: connectionTimeout,
    // set on each connection by the server, so a statement stuck on a lock
    // fails too, not only one whose answer is slow
    statement_timeout: statementTimeout,
  });
  // an idle client lost its connection (e.g. the database restarted); the
  // pool replaces it. Without a listener this would crash the process.
  pool.on("error", (error) => {
    logger?.error("database connection error", { error });
  });
  return pool;
}

module.exports = { createPool, CONNECTION_TIMEOUT, STATEMENT_TIMEOUT };
