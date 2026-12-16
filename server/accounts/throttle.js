// Login and registration throttling (ADR 0002 section 2), kept in the
// login_throttle table so it survives deploys and works with several tasks.
//
// Two kinds of row, both in login_throttle:
//
// - **Buckets**, keyed `ip:<addr>` (logins) and `ip:register:<addr>`
//   (registrations): a leaky bucket counting attempts, whatever their outcome.
//   `failures` is the bucket's level; one unit drains every `interval` ms
//   (`updated_at` advances by whole intervals so nothing is lost to rounding).
//   An attempt that would overflow `burst` is refused.
// - **Email locks**, keyed `email:<normalized>`, whether or not an account
//   exists: `failures` counts failed logins. From the 5th on, each one locks
//   the email for 1 min, doubling up to 15 min. Never permanent, so nobody can
//   lock a victim out for good. A success deletes the row; failures older than
//   a day are forgotten.
//
// An attempt is counted *before* the password is checked, in one transaction
// holding the rows' locks, and an attempt that would reach the threshold sets
// the lock at once (cleared again if the password turns out right). So
// parallel requests can't slip extra guesses past the limit.
//
// Times come from the injected `now()`, never the database clock, so tests
// can step time.

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;

const DEFAULT_LIMITS = Object.freeze({
  // per IP: 10 logins a minute, burst 20
  loginIp: { burst: 20, interval: MINUTE / 10 },
  // per IP: 5 registrations an hour
  registerIp: { burst: 5, interval: HOUR / 5 },
  // per email: 5 failures, then 1 min doubling to at most 15 min
  email: {
    failures: 5,
    lock: MINUTE,
    maxLock: 15 * MINUTE,
    forgetAfter: 24 * HOUR,
  },
});

/** Rows not touched for this long, and not locked, are deleted by sweep(). */
const SWEEP_AFTER = 24 * HOUR;

/**
 * The next state of a bucket row, or `{ refused, retryAfter }`.
 * Pure; exported for tests.
 */
function stepBucket(row, t, { burst, interval }) {
  const since = Math.max(0, t - row.updatedAt);
  const drained = Math.floor(since / interval);
  const level = Math.max(0, row.failures - drained);
  const updatedAt = level === 0 ? t : row.updatedAt + drained * interval;
  if (level + 1 > burst) {
    return { refused: true, retryAfter: updatedAt + interval - t };
  }
  return { failures: level + 1, updatedAt, lockedUntil: null };
}

/**
 * The next state of an email row after one more attempt (counted as a
 * failure until it succeeds), or `{ refused, retryAfter }` while locked.
 */
function stepEmail(row, t, limits) {
  if (row.lockedUntil !== null && row.lockedUntil > t) {
    return { refused: true, retryAfter: row.lockedUntil - t };
  }
  const previous = t - row.updatedAt > limits.forgetAfter ? 0 : row.failures;
  const failures = previous + 1;
  let lockedUntil = null;
  if (failures >= limits.failures) {
    const doublings = Math.min(failures - limits.failures, 30);
    lockedUntil = t + Math.min(limits.lock * 2 ** doublings, limits.maxLock);
  }
  return { failures, updatedAt: t, lockedUntil };
}

/**
 * @param {object} options
 * @param {import("pg").Pool} options.pool
 * @param {() => number} [options.now] the clock, in ms
 * @param {object} [options.limits] overrides of DEFAULT_LIMITS
 */
function createThrottle({ pool, now = Date.now, limits = {} }) {
  const L = {
    loginIp: { ...DEFAULT_LIMITS.loginIp, ...limits.loginIp },
    registerIp: { ...DEFAULT_LIMITS.registerIp, ...limits.registerIp },
    email: { ...DEFAULT_LIMITS.email, ...limits.email },
  };

  /**
   * Count one attempt against every key in `steps` ({ key: step(row, t) }),
   * atomically. If any key refuses, nothing is written.
   * @returns {Promise<{ok: true} | {ok: false, retryAfter: number}>}
   */
  async function attempt(steps) {
    const t = now();
    const keys = Object.keys(steps).sort();
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      for (const key of keys) {
        await client.query(
          `INSERT INTO login_throttle (key, failures, updated_at)
           VALUES ($1, 0, $2) ON CONFLICT (key) DO NOTHING`,
          [key, new Date(t)],
        );
      }
      const { rows } = await client.query(
        `SELECT key, failures, locked_until, updated_at FROM login_throttle
         WHERE key = ANY($1) ORDER BY key FOR UPDATE`,
        [keys],
      );
      const next = {};
      let retryAfter = 0;
      for (const row of rows) {
        const result = steps[row.key](
          {
            failures: row.failures,
            updatedAt: row.updated_at.getTime(),
            lockedUntil: row.locked_until ? row.locked_until.getTime() : null,
          },
          t,
        );
        if (result.refused)
          retryAfter = Math.max(retryAfter, result.retryAfter);
        next[row.key] = result;
      }
      if (retryAfter > 0) {
        await client.query("ROLLBACK");
        return { ok: false, retryAfter };
      }
      for (const key of keys) {
        const { failures, updatedAt, lockedUntil } = next[key];
        await client.query(
          `UPDATE login_throttle
           SET failures = $2, updated_at = $3, locked_until = $4
           WHERE key = $1`,
          [
            key,
            failures,
            new Date(updatedAt),
            lockedUntil === null ? null : new Date(lockedUntil),
          ],
        );
      }
      await client.query("COMMIT");
      return { ok: true };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  return {
    limits: L,
    /**
     * Count a login (or password check) for this IP and normalised email.
     * Call before verifying the password; call succeeded() if it matched.
     */
    login({ ip, email }) {
      return attempt({
        [`ip:${ip}`]: (row, t) => stepBucket(row, t, L.loginIp),
        [`email:${email}`]: (row, t) => stepEmail(row, t, L.email),
      });
    },
    /** The password was right: forget this email's failures and lock. */
    async succeeded({ email }) {
      await pool.query("DELETE FROM login_throttle WHERE key = $1", [
        `email:${email}`,
      ]);
    },
    /** Count a registration from this IP. */
    register({ ip }) {
      return attempt({
        [`ip:register:${ip}`]: (row, t) => stepBucket(row, t, L.registerIp),
      });
    },
    /** Forget one email's failures (the operator reset). */
    async clearEmail(email, db = pool) {
      await db.query("DELETE FROM login_throttle WHERE key = $1", [
        `email:${email}`,
      ]);
    },
    /** Delete rows nobody has touched for a day and that aren't locked. */
    async sweep() {
      const t = now();
      const { rowCount } = await pool.query(
        `DELETE FROM login_throttle
         WHERE updated_at < $1 AND (locked_until IS NULL OR locked_until < $2)`,
        [new Date(t - SWEEP_AFTER), new Date(t)],
      );
      return rowCount;
    },
  };
}

module.exports = { DEFAULT_LIMITS, createThrottle, stepBucket, stepEmail };
