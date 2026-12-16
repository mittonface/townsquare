// Where live session state is kept between changes. The server holds each
// active session in memory and writes it through to a SessionStore after
// every change, so a durable store can replace the in-memory one without
// touching the protocol code. Two implement it: createMemoryStore() below
// (the default, lost on restart) and createPostgresStore() in db/sessions.js
// (used when DATABASE_URL is set). tests/server/sessionStore.test.js runs
// one contract suite against both.

/**
 * @typedef {object} SessionRecord
 * @property {object} state engine GameState (plain JSON)
 * @property {number | null} expiresAt epoch ms after which the session is
 *   gone; set while nobody is connected, null while anyone is.
 * @property {number} version a positive integer that grows with every write
 *   of this session (optimistic concurrency): a write whose version isn't
 *   greater than the stored one is rejected with a VersionConflictError.
 */

/**
 * @typedef {object} SessionSummary
 * @property {string} id
 * @property {number} version
 * @property {number | null} expiresAt
 */

/**
 * @typedef {object} SessionStore
 * @property {(id: string) => Promise<SessionRecord | undefined>} get
 *   undefined if missing or expired
 * @property {(id: string, record: SessionRecord) => Promise<void>} set
 *   rejects with VersionConflictError if the stored session (unless expired)
 *   has the same or a newer version; the stored one is kept
 * @property {(id: string) => Promise<void>} delete
 * @property {() => Promise<SessionSummary[]>} list sessions that haven't
 *   expired, by id
 * @property {() => Promise<number>} deleteExpired remove expired sessions;
 *   resolves to how many were removed
 */

/** A write was older than (or as old as) the stored session. */
class VersionConflictError extends Error {
  constructor(id, version) {
    super(`Session "${id}" has a newer version than ${version}`);
    this.name = "VersionConflictError";
    this.code = "version_conflict";
    this.session = id;
    this.version = version;
  }
}

/** Check a record before writing it (shared by both stores). */
function checkRecord(record) {
  if (!Number.isSafeInteger(record.version) || record.version < 1) {
    throw new TypeError("SessionRecord.version must be a positive integer");
  }
}

/**
 * A SessionStore in process memory: fast, and lost on restart.
 * @param {{now?: () => number}} [options]
 * @returns {SessionStore & {size: () => number}}
 */
function createMemoryStore({ now = Date.now } = {}) {
  const records = new Map();
  const expired = (record) =>
    record.expiresAt !== null && record.expiresAt <= now();
  return {
    async get(id) {
      const record = records.get(id);
      if (!record) return undefined;
      if (expired(record)) {
        records.delete(id);
        return undefined;
      }
      return structuredClone(record);
    },
    async set(id, record) {
      checkRecord(record);
      const stored = records.get(id);
      if (stored && !expired(stored) && stored.version >= record.version) {
        throw new VersionConflictError(id, record.version);
      }
      records.set(id, structuredClone(record));
    },
    async delete(id) {
      records.delete(id);
    },
    async list() {
      return [...records]
        .filter(([, record]) => !expired(record))
        .map(([id, { version, expiresAt }]) => ({ id, version, expiresAt }))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    },
    async deleteExpired() {
      let removed = 0;
      for (const [id, record] of records) {
        if (expired(record)) {
          records.delete(id);
          removed += 1;
        }
      }
      return removed;
    },
    size: () => records.size,
  };
}

module.exports = { createMemoryStore, VersionConflictError, checkRecord };
