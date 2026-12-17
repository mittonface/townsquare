// Where live session state is kept between changes. The server holds each
// active session in memory and writes it through to a SessionStore after
// every change, so a durable store can replace the in-memory one without
// touching the protocol code. Two implement it: createMemoryStore() below
// (the default, lost on restart) and createPostgresStore() in db/sessions.js
// (used when DATABASE_URL is set). tests/server/sessionStore.test.js runs
// one contract suite against both.
//
// A store never expires anything by itself: the hub (server/v2.js) decides
// when a session with nobody connected closes (#145) and then ends it here
// (`end`), which removes it and remembers its name as ended for a while, so
// joining it says "this session has ended" instead of starting a new game.

/**
 * @typedef {object} SessionRecord
 * @property {object} state engine GameState (plain JSON)
 * @property {number | null} emptySince epoch ms since when nobody has been
 *   connected; null while anyone is.
 * @property {number} version a positive integer that grows with every write
 *   of this session (optimistic concurrency): a write whose version isn't
 *   greater than the stored one is rejected with a VersionConflictError.
 */

/**
 * @typedef {object} SessionSummary
 * @property {string} id
 * @property {number} version
 * @property {number | null} emptySince
 */

/**
 * @typedef {object} SessionStore
 * @property {(id: string) => Promise<SessionRecord | undefined>} get
 *   undefined if missing (or ended)
 * @property {(id: string, record: SessionRecord) => Promise<void>} set
 *   rejects with VersionConflictError if the stored session has the same or
 *   a newer version; the stored one is kept
 * @property {(id: string) => Promise<void>} delete
 * @property {() => Promise<SessionSummary[]>} list every stored session, by id
 * @property {(id: string, options: {version: number, at: number}) => Promise<boolean>} end
 *   close a session for good: remove it, unless the stored version is newer
 *   than `version` (someone wrote it since), and remember its name as ended
 *   at `at`. Resolves whether it was ended
 * @property {(id: string) => Promise<number | undefined>} endedAt when the
 *   session with this name was ended, if it was (and isn't forgotten yet)
 * @property {(before: number) => Promise<number>} forgetEnded forget the
 *   names ended before `before`, so they can be used again; resolves to how
 *   many were forgotten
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
 * @returns {SessionStore & {size: () => number}}
 */
function createMemoryStore() {
  const records = new Map();
  /** name -> when it was ended */
  const ended = new Map();
  return {
    async get(id) {
      const record = records.get(id);
      return record ? structuredClone(record) : undefined;
    },
    async set(id, record) {
      checkRecord(record);
      const stored = records.get(id);
      if (stored && stored.version >= record.version) {
        throw new VersionConflictError(id, record.version);
      }
      records.set(id, structuredClone(record));
    },
    async delete(id) {
      records.delete(id);
    },
    async list() {
      return [...records]
        .map(([id, { version, emptySince }]) => ({ id, version, emptySince }))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    },
    async end(id, { version, at }) {
      const stored = records.get(id);
      if (!stored || stored.version > version) return false;
      records.delete(id);
      ended.set(id, at);
      return true;
    },
    async endedAt(id) {
      return ended.get(id);
    },
    async forgetEnded(before) {
      let forgotten = 0;
      for (const [id, at] of ended) {
        if (at < before) {
          ended.delete(id);
          forgotten += 1;
        }
      }
      return forgotten;
    },
    size: () => records.size,
  };
}

module.exports = { createMemoryStore, VersionConflictError, checkRecord };
