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
// A storyteller hosting that name again starts a fresh one (`create`, #281),
// which clears the ended name.
//
// Each session under a name is a separate incarnation with its own `key`
// (live_sessions.id in Postgres): writes and ends name the key, so a late
// write or close meant for an earlier game under the name never touches the
// game started there since.

/**
 * @typedef {object} SessionRecord
 * @property {object} state engine GameState (plain JSON)
 * @property {number | null} emptySince epoch ms since when nobody has been
 *   connected; null while anyone is.
 * @property {number} version a positive integer that grows with every write
 *   of this session (optimistic concurrency): a write whose version isn't
 *   greater than the stored one is rejected with a VersionConflictError.
 * @property {string} [key] which incarnation of the name this is (set by
 *   the store: `create` returns it, `get` and `list` include it). A write
 *   with a key only replaces that incarnation; one without (tests, tools)
 *   creates the session if there is none.
 */

/**
 * @typedef {object} SessionSummary
 * @property {string} id
 * @property {number} version
 * @property {number | null} emptySince
 * @property {string} key see SessionRecord
 * @property {number} updatedAt epoch ms of its last write (create or set):
 *   for a session stored as connected to (emptySince null), the last sign
 *   that someone, perhaps on another server task, still is
 */

/**
 * @typedef {object} SessionStore
 * @property {(id: string) => Promise<SessionRecord | undefined>} get
 *   undefined if missing (or ended)
 * @property {(id: string, record: SessionRecord) => Promise<string | undefined>} create
 *   start a new session under name `id` (#281): stored with a new key, which
 *   it resolves to, and the name no longer ended. Atomic, also across server
 *   tasks sharing the store: resolves undefined, changing nothing, if a
 *   session under that name is stored already (a live name can't be taken)
 * @property {(id: string, record: SessionRecord) => Promise<void>} set
 *   rejects with VersionConflictError if the stored session has the same or
 *   a newer version, or (with `record.key`) is another incarnation or gone;
 *   the stored one is kept
 * @property {(id: string) => Promise<void>} delete
 * @property {() => Promise<SessionSummary[]>} list every stored session, by id
 * @property {(id: string, options: {version: number, at: number, key?: string}) => Promise<boolean>} end
 *   close a session for good: remove it, unless the stored version is newer
 *   than `version` (someone wrote it since) or it isn't incarnation `key`
 *   (started again since), and remember its name as ended at `at`.
 *   Resolves whether it was ended
 * @property {(id: string) => Promise<number | undefined>} endedAt when the
 *   session with this name was ended, if it was (and isn't forgotten yet)
 * @property {(before: number) => Promise<number>} forgetEnded forget the
 *   names ended before `before`, so they can be used again; resolves to how
 *   many were forgotten
 */

const { randomUUID } = require("crypto");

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
 * @param {{now?: () => number}} [options] the clock for `updatedAt`
 * @returns {SessionStore & {size: () => number}}
 */
function createMemoryStore({ now = Date.now } = {}) {
  /** name -> the stored record, with its key */
  const records = new Map();
  /** name -> when it was ended */
  const ended = new Map();
  return {
    async get(id) {
      if (!records.has(id)) return undefined;
      const record = structuredClone(records.get(id));
      delete record.updatedAt; // list() only
      return record;
    },
    async create(id, record) {
      checkRecord(record);
      if (records.has(id)) return undefined;
      const key = randomUUID();
      records.set(id, { ...structuredClone(record), key, updatedAt: now() });
      ended.delete(id);
      return key;
    },
    async set(id, record) {
      checkRecord(record);
      const stored = records.get(id);
      const otherKey = record.key !== undefined && stored?.key !== record.key;
      if (otherKey || (stored && stored.version >= record.version)) {
        throw new VersionConflictError(id, record.version);
      }
      records.set(id, {
        ...structuredClone(record),
        key: stored?.key ?? randomUUID(),
        updatedAt: now(),
      });
    },
    async delete(id) {
      records.delete(id);
    },
    async list() {
      return [...records]
        .map(([id, { version, emptySince, key, updatedAt }]) => ({
          id,
          version,
          emptySince,
          key,
          updatedAt,
        }))
        .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    },
    async end(id, { version, at, key }) {
      const stored = records.get(id);
      if (!stored || stored.version > version) return false;
      if (key !== undefined && stored.key !== key) return false;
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
