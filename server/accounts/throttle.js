// Login and registration throttling (ADR 0002 section 2), kept in the
// login_throttle table so it survives deploys and works with several tasks.
//
// Two kinds of row, both in login_throttle:
//
// - **Buckets**: a leaky bucket counting attempts, whatever their outcome.
//   `failures` is the bucket's level; one unit drains every `interval` ms
//   (`updated_at` advances by whole intervals so nothing is lost to rounding).
//   An attempt that would overflow `burst` is refused. Keys:
//   - `ip:<addr>`: logins (and signed-in password checks) per client (an
//     IPv4 address or IPv6 /64), and per IPv6 /48 (`ip:<prefix>::/48`), so a
//     routed /48 isn't 65,536 clients;
//   - `ip:register:<addr>`: registrations per client and per IPv6 /48;
//   - `global:register` and `global:email-taken`: high ceilings on
//     registrations and on "email taken" (409) answers across all clients,
//     against probing from very many addresses;
//   - `email:<normalized>`: logins to one email from *every* client, whether
//     or not an account exists. It bounds the guesses at an account however
//     many addresses an attacker has. A **known device** of the account (its
//     device cookie, see store.js) skips it, so an attacker who keeps it full
//     can't keep the owner out on a browser they have logged in on before;
//   - `account:<id>`: wrong-password guesses on signed-in requests (password
//     change, deletion), which never touch the email's keys;
//   - `account:<id> avatar`: avatar uploads (#150), which decode and
//     re-encode images, so cost CPU;
//   - `account:<id> profile`: display name and avatar changes of every kind
//     (#159), each of which reaches every live game the account is in;
//   - email (#331, only with an email transport). Reset-link requests,
//     keyed whether or not an account has the email, so a refusal says
//     nothing about it: `ip:reset:<addr>` per client and IPv6 /48 and
//     `email:<normalized> reset` per email from every client (it bounds the
//     mail one address gets); `account:<id> verify`, verification emails
//     sent again; `global:email`, every email the server sends, from all
//     clients (its sending volume); `ip:reset-confirm:<addr>` and
//     `ip:verify-confirm:<addr>`, links used per client and /48 (a reset
//     one costs a password hash).
// - **Email locks**, keyed `email:<normalized> net:<network>` (a network is
//   an IPv4 address or an IPv6 prefix): `failures` counts failed logins to
//   that email from that network. From the 5th on, each one locks the pair
//   for 1 min, doubling up to 15 min. Never permanent. A success deletes the
//   row; failures older than a day are forgotten. Keyed by network, not the
//   email alone, so an attacker's wrong guesses lock only the attacker: a
//   lock on the email alone, which anyone could refresh from anywhere, would
//   keep the owner out for as long as the attacker liked.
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
  // per IPv6 /48: 60 logins, then 30 a minute
  loginNet: { burst: 60, interval: MINUTE / 30 },
  // per IP: 10 registrations an hour (a deploy smoke test registers 2 a run)
  registerIp: { burst: 10, interval: HOUR / 10 },
  // per IPv6 /48: 20 registrations an hour
  registerNet: { burst: 20, interval: HOUR / 20 },
  // every client: 300 registrations an hour, a safety ceiling far above a
  // real sign-up burst (a game group of 20)
  registerGlobal: { burst: 300, interval: HOUR / 300 },
  // every client: 100 "email taken" answers an hour; past it a taken email
  // gets 429 instead of 409
  emailTaken: { burst: 100, interval: HOUR / 100 },
  // per email, from every client: 30 logins, then 30 an hour (known
  // devices skip it)
  emailGlobal: { burst: 30, interval: HOUR / 30 },
  // per account, signed-in password checks: 10, then 10 an hour
  account: { burst: 10, interval: HOUR / 10 },
  // per account, avatar uploads (#150): 10, then 10 an hour
  avatarUpload: { burst: 10, interval: HOUR / 10 },
  // per account, display name and avatar changes together (#159): 20, then
  // 20 an hour. Each one is a change, a write and a broadcast in every live
  // game the account is in.
  profileEdit: { burst: 20, interval: HOUR / 20 },
  // password-reset emails asked for (#331), per IP: 5, then 5 an hour
  resetIp: { burst: 5, interval: HOUR / 5 },
  // per IPv6 /48: 10, then 10 an hour
  resetNet: { burst: 10, interval: HOUR / 10 },
  // per email, from every client: 3, then 3 an hour
  resetEmail: { burst: 3, interval: HOUR / 3 },
  // every client: 100 emails an hour of every kind, a ceiling on the mail
  // the server sends
  mailGlobal: { burst: 100, interval: HOUR / 100 },
  // verification emails sent again, per account: 3, then 3 an hour
  verifySend: { burst: 3, interval: HOUR / 3 },
  // new passwords from reset links (and, under their own keys,
  // verification links), per IP and per /48: 10, then 10 an hour
  resetConfirmIp: { burst: 10, interval: HOUR / 10 },
  resetConfirmNet: { burst: 20, interval: HOUR / 20 },
  // per email and network: 5 failures, then 1 min doubling to at most 15 min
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
 * The per-client bucket `ip:<ip>`, and `ip:<net>` too when the client's
 * network is coarser (an IPv6 /48).
 */
function ipBuckets(ip, net, clientLimits, netLimits) {
  return {
    [`ip:${ip}`]: (row, t) => stepBucket(row, t, clientLimits),
    ...(net === ip
      ? {}
      : { [`ip:${net}`]: (row, t) => stepBucket(row, t, netLimits) }),
  };
}

/** The key of the escalating lock for an email and a client network. */
function lockKey(email, net) {
  // normalised emails have no whitespace, so the space can't be forged
  return `email:${email} net:${net}`;
}

/**
 * Delete every throttle row of an email and its account: the email's
 * limit, its locks on every network, and the account's signed-in limit.
 * (Operator reset and account deletion.)
 */
async function clearAccount(db, { email, accountId }) {
  await db.query(
    `DELETE FROM login_throttle
     WHERE key = $1 OR starts_with(key, $1 || ' ')
        OR key = $2 OR starts_with(key, $2 || ' ')`,
    [`email:${email}`, `account:${accountId}`],
  );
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
    loginNet: { ...DEFAULT_LIMITS.loginNet, ...limits.loginNet },
    registerNet: { ...DEFAULT_LIMITS.registerNet, ...limits.registerNet },
    registerGlobal: {
      ...DEFAULT_LIMITS.registerGlobal,
      ...limits.registerGlobal,
    },
    emailTaken: { ...DEFAULT_LIMITS.emailTaken, ...limits.emailTaken },
    emailGlobal: { ...DEFAULT_LIMITS.emailGlobal, ...limits.emailGlobal },
    account: { ...DEFAULT_LIMITS.account, ...limits.account },
    avatarUpload: { ...DEFAULT_LIMITS.avatarUpload, ...limits.avatarUpload },
    profileEdit: { ...DEFAULT_LIMITS.profileEdit, ...limits.profileEdit },
    resetIp: { ...DEFAULT_LIMITS.resetIp, ...limits.resetIp },
    resetNet: { ...DEFAULT_LIMITS.resetNet, ...limits.resetNet },
    resetEmail: { ...DEFAULT_LIMITS.resetEmail, ...limits.resetEmail },
    mailGlobal: { ...DEFAULT_LIMITS.mailGlobal, ...limits.mailGlobal },
    verifySend: { ...DEFAULT_LIMITS.verifySend, ...limits.verifySend },
    resetConfirmIp: {
      ...DEFAULT_LIMITS.resetConfirmIp,
      ...limits.resetConfirmIp,
    },
    resetConfirmNet: {
      ...DEFAULT_LIMITS.resetConfirmNet,
      ...limits.resetConfirmNet,
    },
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
     * Count a login from client `ip` on network `net` to a normalised email.
     * `knownDevice`: the request comes from a known device of that email's
     * account, which skips the email's limit across all clients. Call before
     * verifying the password; call succeeded() if it matched.
     */
    login({ ip, net = ip, email, knownDevice = false }) {
      return attempt({
        ...ipBuckets(ip, net, L.loginIp, L.loginNet),
        [lockKey(email, net)]: (row, t) => stepEmail(row, t, L.email),
        ...(knownDevice
          ? {}
          : {
              [`email:${email}`]: (row, t) => stepBucket(row, t, L.emailGlobal),
            }),
      });
    },
    /** The password was right: forget this network's failures and lock. */
    async succeeded({ email, net }) {
      await pool.query("DELETE FROM login_throttle WHERE key = $1", [
        lockKey(email, net),
      ]);
    },
    /**
     * Count a password check by a signed-in account (password change,
     * deletion) from client `ip`. Never uses the email's keys, so nobody
     * else's guesses can block it.
     */
    reauthenticate({ ip, net = ip, accountId }) {
      return attempt({
        ...ipBuckets(ip, net, L.loginIp, L.loginNet),
        [`account:${accountId}`]: (row, t) => stepBucket(row, t, L.account),
      });
    },
    /**
     * Count an avatar upload by an account (#150): against its uploads and
     * its profile edits.
     */
    avatarUpload({ accountId }) {
      return attempt({
        [`account:${accountId} avatar`]: (row, t) =>
          stepBucket(row, t, L.avatarUpload),
        [`account:${accountId} profile`]: (row, t) =>
          stepBucket(row, t, L.profileEdit),
      });
    },
    /**
     * Count a display name or avatar change by an account (#159): each one
     * reaches every live game the account is in.
     */
    profileEdit({ accountId }) {
      return attempt({
        [`account:${accountId} profile`]: (row, t) =>
          stepBucket(row, t, L.profileEdit),
      });
    },
    /** Count a registration from client `ip` on network `net`. */
    register({ ip, net = ip }) {
      return attempt({
        ...ipBuckets(
          `register:${ip}`,
          `register:${net}`,
          L.registerIp,
          L.registerNet,
        ),
        "global:register": (row, t) => stepBucket(row, t, L.registerGlobal),
      });
    },
    /**
     * Count an "email taken" answer across all clients; not ok past the
     * cap, when the answer should be a 429 instead.
     */
    emailTaken() {
      return attempt({
        "global:email-taken": (row, t) => stepBucket(row, t, L.emailTaken),
      });
    },
    /**
     * Count a request for a password-reset email (#331) from client `ip` on
     * network `net` for a normalised email, whether or not an account has
     * it: every answer, a refusal included, is the same for both.
     */
    passwordReset({ ip, net = ip, email }) {
      return attempt({
        ...ipBuckets(`reset:${ip}`, `reset:${net}`, L.resetIp, L.resetNet),
        [`email:${email} reset`]: (row, t) => stepBucket(row, t, L.resetEmail),
        "global:email": (row, t) => stepBucket(row, t, L.mailGlobal),
      });
    },
    /**
     * Count a verification email to an account (#331): sent again from the
     * app, against the account's limit and the server's; or, with
     * `automatic` (on registering), against the server's alone.
     */
    verifyEmail({ accountId, automatic = false }) {
      return attempt({
        ...(automatic
          ? {}
          : {
              [`account:${accountId} verify`]: (row, t) =>
                stepBucket(row, t, L.verifySend),
            }),
        "global:email": (row, t) => stepBucket(row, t, L.mailGlobal),
      });
    },
    /** Count a verification link used, by client and network. */
    verifyConfirm({ ip, net = ip }) {
      return attempt(
        ipBuckets(
          `verify-confirm:${ip}`,
          `verify-confirm:${net}`,
          L.resetConfirmIp,
          L.resetConfirmNet,
        ),
      );
    },
    /** Count a new password set from a reset link, by client and network. */
    passwordResetConfirm({ ip, net = ip }) {
      return attempt(
        ipBuckets(
          `reset-confirm:${ip}`,
          `reset-confirm:${net}`,
          L.resetConfirmIp,
          L.resetConfirmNet,
        ),
      );
    },
    /** Forget one account's failures and locks (the operator reset). */
    clearAccount: (which, db = pool) => clearAccount(db, which),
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

module.exports = {
  DEFAULT_LIMITS,
  clearAccount,
  createThrottle,
  lockKey,
  stepBucket,
  stepEmail,
};
