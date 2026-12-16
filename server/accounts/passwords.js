// Password hashing (ADR 0002 section 2): argon2id with RFC 9106's second
// recommended setting and one lane, and at most a few hashes at once so the
// login endpoint can't be used to exhaust memory.
const crypto = require("crypto");
const argon2 = require("argon2");

/** m = 64 MiB, t = 3, p = 1, 32-byte tag; the library uses a 16-byte salt. */
const ARGON2_PARAMS = Object.freeze({
  memoryCost: 64 * 1024, // KiB
  timeCost: 3,
  parallelism: 1,
  hashLength: 32,
});

/** Thrown when too many hashes are already waiting for a slot. */
class HasherBusyError extends Error {
  constructor() {
    super("password hasher busy");
    this.name = "HasherBusyError";
  }
}

/**
 * A counting semaphore: run(fn) waits until fewer than `max` calls are
 * running. At most `maxQueue` calls may wait; more are refused with
 * HasherBusyError rather than piling up.
 */
function createSemaphore(max, maxQueue) {
  let running = 0;
  const waiting = [];
  function release() {
    running--;
    const next = waiting.shift();
    if (next) next();
  }
  return {
    get running() {
      return running;
    },
    get waiting() {
      return waiting.length;
    },
    async run(fn) {
      if (running >= max) {
        if (waiting.length >= maxQueue) throw new HasherBusyError();
        await new Promise((resolve) => waiting.push(resolve));
      }
      running++;
      try {
        return await fn();
      } finally {
        release();
      }
    },
  };
}

/**
 * @param {object} [options]
 * @param {object} [options.params] argon2 parameters; ARGON2_PARAMS unless
 *   overridden (tests use cheaper ones)
 * @param {number} [options.maxConcurrent=4] hashes running at once
 * @param {number} [options.maxQueue=200] hashes waiting for a slot
 */
function createPasswordHasher({
  params = ARGON2_PARAMS,
  maxConcurrent = 4,
  maxQueue = 200,
} = {}) {
  const options = { ...ARGON2_PARAMS, ...params, type: argon2.argon2id };
  const semaphore = createSemaphore(maxConcurrent, maxQueue);
  let dummy;

  const hasher = {
    params: options,
    semaphore,
    /** argon2id PHC string of `password`. */
    hash(password) {
      return semaphore.run(() => argon2.hash(password, options));
    },
    /** Whether `password` matches `digest`; false for a malformed digest. */
    verify(digest, password) {
      return semaphore.run(async () => {
        try {
          return await argon2.verify(digest, password);
        } catch {
          return false;
        }
      });
    },
    /** Whether `digest` was made with other parameters than ours. */
    needsRehash(digest) {
      try {
        return argon2.needsRehash(digest, options);
      } catch {
        return true;
      }
    },
    /**
     * A hash of a random password with our parameters, made once. Logins
     * for unknown emails verify against it so they take as long as real ones.
     */
    dummyHash() {
      dummy ??= argon2
        .hash(crypto.randomBytes(32).toString("base64"), options)
        .catch((error) => {
          dummy = undefined;
          throw error;
        });
      return dummy;
    },
  };
  return hasher;
}

module.exports = {
  ARGON2_PARAMS,
  HasherBusyError,
  createPasswordHasher,
  createSemaphore,
};
