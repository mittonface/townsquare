// The durable SessionStore: live sessions in the live_sessions table
// (server/migrations/0001_initial_schema.sql). Same interface and behaviour
// as createMemoryStore() in ../sessions.js.
//
// The engine state is saved whole as JSONB. Writes use optimistic
// concurrency on `version`: the upsert only replaces a row with an older
// version (or one that has expired), so a late or duplicate write can't
// overwrite a newer state; it is rejected with a VersionConflictError.
// Expiry is compared against the store's `now()`, not the database clock, so
// the server and the store agree on when a session is gone.
const { VersionConflictError, checkRecord } = require("../sessions");

const toDate = (ms) => (ms === null ? null : new Date(ms));
const toMs = (date) => (date === null ? null : date.getTime());

/**
 * @param {import("pg").Pool} pool
 * @param {{now?: () => number}} [options]
 * @returns {import("../sessions").SessionStore}
 */
function createPostgresStore(pool, { now = Date.now } = {}) {
  return {
    async get(id) {
      const { rows } = await pool.query(
        `SELECT state, version, expires_at FROM live_sessions
          WHERE name = $1 AND (expires_at IS NULL OR expires_at > $2)`,
        [id, new Date(now())],
      );
      if (!rows.length) return undefined;
      const [row] = rows;
      return {
        state: row.state,
        version: row.version,
        expiresAt: toMs(row.expires_at),
      };
    },

    async set(id, record) {
      checkRecord(record);
      // An expired row counts as gone: a new session under the same name
      // replaces it (with a new id) whatever its version.
      const { rowCount } = await pool.query(
        `INSERT INTO live_sessions (name, state, version, expires_at, updated_at)
         VALUES ($1, $2::jsonb, $3, $4, $5)
         ON CONFLICT (name) DO UPDATE SET
           id = CASE WHEN live_sessions.expires_at <= EXCLUDED.updated_at
                     THEN gen_random_uuid() ELSE live_sessions.id END,
           created_at = CASE WHEN live_sessions.expires_at <= EXCLUDED.updated_at
                     THEN EXCLUDED.updated_at ELSE live_sessions.created_at END,
           state = EXCLUDED.state,
           version = EXCLUDED.version,
           expires_at = EXCLUDED.expires_at,
           updated_at = EXCLUDED.updated_at
         WHERE live_sessions.version < EXCLUDED.version
            OR live_sessions.expires_at <= EXCLUDED.updated_at`,
        [
          id,
          JSON.stringify(record.state),
          record.version,
          toDate(record.expiresAt),
          new Date(now()),
        ],
      );
      if (rowCount === 0) throw new VersionConflictError(id, record.version);
    },

    async delete(id) {
      await pool.query("DELETE FROM live_sessions WHERE name = $1", [id]);
    },

    async list() {
      const { rows } = await pool.query(
        `SELECT name, version, expires_at FROM live_sessions
          WHERE expires_at IS NULL OR expires_at > $1
          ORDER BY name`,
        [new Date(now())],
      );
      return rows.map((row) => ({
        id: row.name,
        version: row.version,
        expiresAt: toMs(row.expires_at),
      }));
    },

    async deleteExpired() {
      const { rowCount } = await pool.query(
        "DELETE FROM live_sessions WHERE expires_at <= $1",
        [new Date(now())],
      );
      return rowCount;
    },
  };
}

module.exports = { createPostgresStore };
