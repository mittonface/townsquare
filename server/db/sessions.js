// The durable SessionStore: live sessions in the live_sessions table, and
// the names of closed ones in ended_sessions (server/migrations/0001 and
// 0004). Same interface and behaviour as createMemoryStore() in
// ../sessions.js.
//
// The engine state is saved whole as JSONB. Writes use optimistic
// concurrency on `version`: a write only replaces a row with an older
// version, so a late or duplicate write can't overwrite a newer state; it is
// rejected with a VersionConflictError. A record's `key` is its row's id:
// writes and ends with a key touch only that row, never a session started
// under the same name since (#281). Nothing expires here: the hub decides
// when a session closes and calls end().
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
        "SELECT id, state, version, empty_since FROM live_sessions WHERE name = $1",
        [id],
      );
      if (!rows.length) return undefined;
      const [row] = rows;
      return {
        state: row.state,
        version: row.version,
        emptySince: toMs(row.empty_since),
        key: row.id,
      };
    },

    async create(id, record) {
      checkRecord(record);
      // Two statements in one transaction, in this order. The insert takes
      // the name, or finds it taken: a concurrent create, or a session not
      // yet ended, waits on the other transaction first (the unique index),
      // so of two creates exactly one inserts. Only then is the ended name
      // cleared, by a statement that sees everything committed before it:
      // an end() of the name's previous session that committed meanwhile
      // can't leave the name marked ended behind it.
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const { rows } = await client.query(
          `INSERT INTO live_sessions (name, state, version, empty_since, updated_at)
           VALUES ($1, $2::jsonb, $3, $4, $5)
           ON CONFLICT (name) DO NOTHING
           RETURNING id`,
          [
            id,
            JSON.stringify(record.state),
            record.version,
            toDate(record.emptySince),
            new Date(now()),
          ],
        );
        if (rows.length) {
          await client.query("DELETE FROM ended_sessions WHERE name = $1", [
            id,
          ]);
        }
        await client.query("COMMIT");
        return rows[0]?.id;
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },

    async set(id, record) {
      checkRecord(record);
      if (record.key !== undefined) {
        // that session only: not if it has ended, or the name was hosted
        // again since
        const { rowCount } = await pool.query(
          `UPDATE live_sessions SET
             state = $3::jsonb, version = $4, empty_since = $5, updated_at = $6
           WHERE name = $1 AND id = $2 AND version < $4`,
          [
            id,
            record.key,
            JSON.stringify(record.state),
            record.version,
            toDate(record.emptySince),
            new Date(now()),
          ],
        );
        if (rowCount === 0) throw new VersionConflictError(id, record.version);
        return;
      }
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
        `SELECT name, id, version, empty_since, updated_at
         FROM live_sessions ORDER BY name`,
      );
      return rows.map((row) => ({
        id: row.name,
        version: row.version,
        emptySince: toMs(row.empty_since),
        key: row.id,
        updatedAt: row.updated_at.getTime(),
      }));
    },

    async end(id, { version, at, key }) {
      // one statement: the row goes and the name is remembered together;
      // with a key, only that session's row (not one hosted since, #281)
      const { rowCount } = await pool.query(
        `WITH gone AS (
           DELETE FROM live_sessions
           WHERE name = $1 AND version <= $2 AND ($4::uuid IS NULL OR id = $4)
           RETURNING name, id
         )
         INSERT INTO ended_sessions (name, live_session_id, ended_at)
         SELECT name, id, $3 FROM gone
         ON CONFLICT (name) DO UPDATE SET
           live_session_id = EXCLUDED.live_session_id,
           ended_at = EXCLUDED.ended_at`,
        [id, version, new Date(at), key ?? null],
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
