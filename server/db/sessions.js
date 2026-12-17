// The durable SessionStore: live sessions in the live_sessions table, and
// the names of closed ones in ended_sessions (server/migrations/0001 and
// 0004). Same interface and behaviour as createMemoryStore() in
// ../sessions.js.
//
// The engine state is saved whole as JSONB. Writes use optimistic
// concurrency on `version`: the upsert only replaces a row with an older
// version, so a late or duplicate write can't overwrite a newer state; it is
// rejected with a VersionConflictError. Nothing expires here: the hub
// decides when a session closes and calls end().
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
        "SELECT state, version, empty_since FROM live_sessions WHERE name = $1",
        [id],
      );
      if (!rows.length) return undefined;
      const [row] = rows;
      return {
        state: row.state,
        version: row.version,
        emptySince: toMs(row.empty_since),
      };
    },

    async set(id, record) {
      checkRecord(record);
      const { rowCount } = await pool.query(
        `INSERT INTO live_sessions (name, state, version, empty_since, updated_at)
         VALUES ($1, $2::jsonb, $3, $4, $5)
         ON CONFLICT (name) DO UPDATE SET
           state = EXCLUDED.state,
           version = EXCLUDED.version,
           empty_since = EXCLUDED.empty_since,
           updated_at = EXCLUDED.updated_at
         WHERE live_sessions.version < EXCLUDED.version`,
        [
          id,
          JSON.stringify(record.state),
          record.version,
          toDate(record.emptySince),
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
        "SELECT name, version, empty_since FROM live_sessions ORDER BY name",
      );
      return rows.map((row) => ({
        id: row.name,
        version: row.version,
        emptySince: toMs(row.empty_since),
      }));
    },

    async end(id, { version, at }) {
      // one statement: the row goes and the name is remembered together
      const { rowCount } = await pool.query(
        `WITH gone AS (
           DELETE FROM live_sessions WHERE name = $1 AND version <= $2
           RETURNING name, id
         )
         INSERT INTO ended_sessions (name, live_session_id, ended_at)
         SELECT name, id, $3 FROM gone
         ON CONFLICT (name) DO UPDATE SET
           live_session_id = EXCLUDED.live_session_id,
           ended_at = EXCLUDED.ended_at`,
        [id, version, new Date(at)],
      );
      return rowCount > 0;
    },

    async endedAt(id) {
      const { rows } = await pool.query(
        "SELECT ended_at FROM ended_sessions WHERE name = $1",
        [id],
      );
      return rows.length ? rows[0].ended_at.getTime() : undefined;
    },

    async forgetEnded(before) {
      const { rowCount } = await pool.query(
        "DELETE FROM ended_sessions WHERE ended_at < $1",
        [new Date(before)],
      );
      return rowCount;
    },
  };
}

module.exports = { createPostgresStore };
