// Where live session state is kept between changes. The server holds each
// active session in memory and writes it through to a SessionStore after
// every change, so a durable store (DynamoDB / Redis, ADR 0001 section 4)
// can replace the in-memory one without touching the protocol code.

/**
 * @typedef {object} SessionRecord
 * @property {object} state engine GameState (plain JSON)
 * @property {number | null} expiresAt epoch ms after which the session is
 *   gone; set while nobody is connected, null while anyone is. A durable store
 *   maps it to its own TTL attribute.
 */

/**
 * @typedef {object} SessionStore
 * @property {(id: string) => Promise<SessionRecord | undefined>} get
 *   undefined if missing or expired
 * @property {(id: string, record: SessionRecord) => Promise<void>} set
 * @property {(id: string) => Promise<void>} delete
 */

/**
 * A SessionStore in process memory: fast, and lost on restart.
 * @param {{now?: () => number}} [options]
 * @returns {SessionStore & {size: () => number}}
 */
function createMemoryStore({ now = Date.now } = {}) {
  const records = new Map();
  return {
    async get(id) {
      const record = records.get(id);
      if (!record) return undefined;
      if (record.expiresAt !== null && record.expiresAt <= now()) {
        records.delete(id);
        return undefined;
      }
      return structuredClone(record);
    },
    async set(id, record) {
      records.set(id, structuredClone(record));
    },
    async delete(id) {
      records.delete(id);
    },
    size: () => records.size,
  };
}

module.exports = { createMemoryStore };
