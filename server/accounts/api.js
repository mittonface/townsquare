// The accounts HTTP API under /api/ (ADR 0002 sections 2 and 4): register,
// login, logout, me, display name and password changes. JSON only.
//
// Security notes (the ADR has the reasoning):
// - Auth sessions are an httpOnly, Secure, SameSite=Strict, __Host- cookie
//   holding 32 random bytes; the database keeps only their SHA-256.
// - Every non-GET request needs an allowed Origin (ALLOWED_ORIGINS, as for
//   the WebSocket) and Content-Type: application/json, which a cross-site
//   form can't send without a CORS preflight; we never answer one.
// - Login answers the same 401 for an unknown email and a wrong password,
//   and verifies against a dummy hash for unknown emails so timing matches.
// - Throttling is in throttle.js.
const net = require("net");
const { createAccountStore, hashToken, sessionKey } = require("./store");
const { deleteAccount } = require("./deletion");
const { exportAccount } = require("./export");
const { createThrottle } = require("./throttle");
const { HasherBusyError, createPasswordHasher } = require("./passwords");
const {
  normalizeDisplayName,
  normalizeEmail,
  normalizePassword,
  passwordProblem,
  shapeProblem,
} = require("./inputs");
const { DEVICE_LIFETIME, SESSION_LIFETIME } = require("./store");

/** Live-game hooks (server/v2.js) for account changes; no-ops by default. */
const NO_EVENTS = {
  /** The account's display name changed: rename it in its live games. */
  displayNameChanged() {},
  /** These auth sessions (sessionKey values) ended: close their sockets. */
  sessionsRevoked() {},
  /**
   * An auth session was replaced by a new one on the same device (password
   * change): its sockets now belong to the new one (`from`, `to` keys).
   */
  sessionRotated() {},
  /**
   * The account was deleted (`{ id, sessionKeys }`): close its sockets and
   * remove its member from its live games. May return a promise, which the
   * response waits for.
   */
  accountDeleted() {},
};

/** Largest request body, in bytes. Every valid body is far smaller. */
const MAX_BODY_BYTES = 4096;

const SECURE_COOKIE = "__Host-ts_session";
// Only for plain-HTTP development on localhost, where a Secure (and so a
// __Host-) cookie isn't stored by every browser.
const INSECURE_COOKIE = "ts_session";
// The known-device cookie (throttle.js): set by a successful login or
// registration, kept after logout.
const SECURE_DEVICE_COOKIE = "__Host-ts_device";
const INSECURE_DEVICE_COOKIE = "ts_device";

const JSON_TYPE = /^application\/json\s*(;\s*charset="?utf-8"?\s*)?$/i;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const INVALID_CREDENTIALS = {
  error: "invalid_credentials",
  message: "Incorrect email or password",
};
const TOO_MANY_ATTEMPTS = {
  error: "too_many_attempts",
  message: "Too many attempts. Try again later.",
};

class HttpError extends Error {
  constructor(status, error, message, headers = {}) {
    super(message);
    this.status = status;
    this.body = { error, message };
    this.headers = headers;
  }
}

const badRequest = (message, error = "invalid_request") =>
  new HttpError(400, error, message);

function send(res, status, body, headers = {}) {
  if (res.headersSent) return;
  res.statusCode = status;
  for (const [name, value] of Object.entries(headers)) {
    res.setHeader(name, value);
  }
  if (body === undefined) {
    res.end();
  } else {
    res.setHeader("Content-Type", "application/json; charset=utf-8");
    res.end(JSON.stringify(body));
  }
}

/** Read at most `limit` bytes of body; a bigger one is a 413. */
function readBody(req, limit) {
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > limit) {
    return Promise.reject(tooLarge());
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    function onData(chunk) {
      size += chunk.length;
      if (size > limit) {
        cleanup();
        reject(tooLarge());
        return;
      }
      chunks.push(chunk);
    }
    function onEnd() {
      cleanup();
      resolve(Buffer.concat(chunks));
    }
    function onError(error) {
      cleanup();
      reject(error);
    }
    function cleanup() {
      req.off("data", onData);
      req.off("end", onEnd);
      req.off("error", onError);
    }
    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", onError);
  });
}

function tooLarge() {
  return new HttpError(413, "too_large", "Request body too large", {
    Connection: "close",
  });
}

function parseJson(buffer) {
  const text = buffer.toString("utf8");
  if (text.trim() === "") return {};
  try {
    return JSON.parse(text);
  } catch {
    throw badRequest("Body is not valid JSON", "bad_json");
  }
}

/** The value of cookie `name` in a Cookie header, or undefined. */
function readCookie(header, name) {
  if (typeof header !== "string") return undefined;
  for (const part of header.split(";")) {
    const eq = part.indexOf("=");
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) return part.slice(eq + 1).trim();
  }
  return undefined;
}

/** Expand an IPv6 address to its 8 groups. */
function ipv6Groups(address) {
  const [head, tail] = address.split("::");
  const parse = (s) => (s ? s.split(":") : []);
  let left = parse(head);
  let right = tail === undefined ? [] : parse(tail);
  // an embedded IPv4 address counts as two groups
  const expandV4 = (groups) => {
    const last = groups[groups.length - 1];
    if (last && last.includes(".")) {
      const [a, b, c, d] = last.split(".").map(Number);
      groups.splice(
        -1,
        1,
        ((a << 8) | b).toString(16),
        ((c << 8) | d).toString(16),
      );
    }
    return groups;
  };
  if (tail === undefined) left = expandV4(left);
  else right = expandV4(right);
  const missing = 8 - left.length - right.length;
  return [...left, ...Array(Math.max(0, missing)).fill("0"), ...right].map(
    (g) => parseInt(g, 16).toString(16),
  );
}

/**
 * The throttling key for a client address: IPv4 as is, IPv6 by its /64
 * (one host usually controls a whole /64), IPv4-mapped IPv6 as IPv4.
 */
function clientKey(address) {
  let ip = String(address || "").replace(/%.*$/, "");
  const mapped = ip.match(/^::ffff:(\d+\.\d+\.\d+\.\d+)$/i);
  if (mapped) ip = mapped[1];
  if (net.isIPv4(ip)) return ip;
  if (net.isIPv6(ip))
    return `${ipv6Groups(ip.toLowerCase()).slice(0, 4).join(":")}::/64`;
  return "unknown";
}

/**
 * The client's network, for limits a routed IPv6 prefix mustn't multiply:
 * an IPv6 address's /48 (a site's usual allocation); IPv4 as clientKey.
 */
function clientNetwork(address) {
  const key = clientKey(address);
  if (!key.endsWith("::/64")) return key;
  return `${key.split(":").slice(0, 3).join(":")}::/48`;
}

/**
 * The client's address. Behind `trustProxy` proxies (each appending to
 * X-Forwarded-For), it is the entry the outermost trusted proxy added.
 */
function clientAddress(req, trustProxy) {
  if (trustProxy > 0) {
    const forwarded = String(req.headers["x-forwarded-for"] || "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (forwarded.length > 0) {
      return forwarded[Math.max(0, forwarded.length - trustProxy)];
    }
  }
  return req.socket.remoteAddress;
}

/**
 * Answering before the body was read: close the connection, so the unread
 * bytes can't be taken for the next request on it.
 */
function closeIfUnread(req) {
  return req.complete ? {} : { Connection: "close" };
}

/**
 * The /api handler when there is no database: every endpoint is 503, and so
 * is every /v2 upgrade (live games need accounts).
 */
function createUnavailableApi() {
  return {
    available: false,
    async authenticateUpgrade() {
      return null;
    },
    async handle(req, res) {
      send(
        res,
        503,
        { error: "accounts_unavailable", message: "Accounts unavailable" },
        { "Cache-Control": "no-store", ...closeIfUnread(req) },
      );
    },
    async sweep() {},
  };
}

/**
 * @param {object} options
 * @param {import("pg").Pool} options.pool
 * @param {(origin: string | undefined) => boolean} options.isAllowedOrigin
 * @param {object} options.logger
 * @param {() => number} [options.now] the clock, in ms (tests step it)
 * @param {ReturnType<typeof createPasswordHasher>} [options.hasher]
 * @param {object} [options.argon2] argon2 parameter overrides for the default hasher
 * @param {object} [options.limits] throttle limit overrides
 * @param {boolean} [options.insecureCookies] allow a non-Secure cookie for
 *   plain-HTTP requests to localhost (development only)
 * @param {number} [options.trustProxy=0] proxies in front of the server
 *   whose X-Forwarded-For entries are trusted
 * @param {number} [options.maxBodyBytes=4096]
 * @param {Partial<typeof NO_EVENTS>} [options.events] live-game hooks for
 *   display name changes and revoked auth sessions
 */
function createAccountsApi({
  pool,
  isAllowedOrigin,
  logger,
  now = Date.now,
  hasher,
  argon2,
  limits,
  insecureCookies = false,
  trustProxy = 0,
  maxBodyBytes = MAX_BODY_BYTES,
  events,
}) {
  events = { ...NO_EVENTS, ...events };
  trustProxy = Math.max(0, Math.floor(trustProxy));
  hasher ??= createPasswordHasher(argon2 ? { params: argon2 } : undefined);
  const store = createAccountStore(pool, now);
  const throttle = createThrottle({ pool, now, limits });
  // make the dummy hash now, so the first unknown-email login isn't slower
  hasher.dummyHash().catch((error) => {
    logger.error("making the dummy password hash failed", { error });
  });

  /** Whether this request may use the non-Secure development cookie. */
  function insecure(req) {
    if (!insecureCookies || req.socket.encrypted) return false;
    const host = String(req.headers.host || "").replace(/:\d+$/, "");
    return LOCAL_HOSTS.has(host.toLowerCase());
  }

  function cookieName(req) {
    return insecure(req) ? INSECURE_COOKIE : SECURE_COOKIE;
  }

  function deviceCookieName(req) {
    return insecure(req) ? INSECURE_DEVICE_COOKIE : SECURE_DEVICE_COOKIE;
  }

  /** Add a Set-Cookie header, keeping any set before. */
  function addCookie(res, cookie) {
    const previous = res.getHeader("Set-Cookie");
    res.setHeader(
      "Set-Cookie",
      previous === undefined ? [cookie] : [].concat(previous, cookie),
    );
  }

  function sessionCookie(req, token, maxAgeMs, name = cookieName(req)) {
    const attributes = [
      `${name}=${token}`,
      "Path=/",
      `Max-Age=${Math.floor(maxAgeMs / 1000)}`,
      "HttpOnly",
    ];
    if (!insecure(req)) attributes.push("Secure");
    attributes.push("SameSite=Strict");
    return attributes.join("; ");
  }

  const clearCookie = (req) => sessionCookie(req, "", 0);

  function tokenOf(req) {
    return readCookie(req.headers.cookie, cookieName(req));
  }

  /** The logged-in account, or a 401. Renews the cookie when it slides. */
  async function requireAccount(req, res) {
    const token = tokenOf(req);
    const auth = token ? await store.authenticate(token) : null;
    if (!auth) {
      throw new HttpError(401, "not_logged_in", "Not logged in", {
        ...(token ? { "Set-Cookie": clearCookie(req) } : {}),
      });
    }
    if (auth.renewed) {
      res.setHeader(
        "Set-Cookie",
        sessionCookie(req, token, auth.expiresAt - now()),
      );
    }
    return { account: auth.account, token };
  }

  function throttled(retryAfter) {
    return new HttpError(
      429,
      TOO_MANY_ATTEMPTS.error,
      TOO_MANY_ATTEMPTS.message,
      { "Retry-After": String(Math.max(1, Math.ceil(retryAfter / 1000))) },
    );
  }

  function check(body, fields) {
    const problem = shapeProblem(body, fields);
    if (problem) throw badRequest(problem);
  }

  /** The request's known-device token, if it sent one. */
  function deviceOf(req) {
    return readCookie(req.headers.cookie, deviceCookieName(req));
  }

  /**
   * Log in as `account`: a new auth session, replacing the request's own.
   * The browser becomes (or stays) a known device of the account.
   */
  async function startSession(req, res, account, { knownDevice = false } = {}) {
    const previous = tokenOf(req);
    if (previous) await store.deleteSession(previous);
    const token = await store.createSession(
      account.id,
      req.headers["user-agent"],
    );
    addCookie(res, sessionCookie(req, token, SESSION_LIFETIME));
    let device = knownDevice ? deviceOf(req) : null;
    if (device) await store.touchDevice(device);
    else device = await store.createDevice(account.id);
    addCookie(
      res,
      sessionCookie(req, device, DEVICE_LIFETIME, deviceCookieName(req)),
    );
  }

  const routes = {
    "/api/register": {
      async POST(req, res, body) {
        check(body, ["email", "password", "displayName"]);
        const email = normalizeEmail(body.email);
        if (!email)
          throw badRequest("Enter a valid email address", "invalid_email");
        const displayName = normalizeDisplayName(body.displayName);
        if (!displayName) {
          throw badRequest(
            "Display name must be 1 to 40 characters",
            "invalid_display_name",
          );
        }
        const password = normalizePassword(body.password);
        const problem = password
          ? passwordProblem(password, email.normalized)
          : "Password must be 8 to 128 characters";
        if (problem) throw badRequest(problem, "invalid_password");

        const allowed = await throttle.register({
          ip: req.clientKey,
          net: req.clientNet,
        });
        if (!allowed.ok) throw throttled(allowed.retryAfter);

        const passwordHash = await hasher.hash(password);
        const account = await store.createAccount({
          ...email,
          passwordHash,
          displayName,
        });
        if (!account) {
          // ADR 0002: with no email to send a quiet notice to, registration
          // reveals that an address is taken; the IP and network limits, and
          // a cap on these answers across all clients, bound probing
          const capped = await throttle.emailTaken();
          if (!capped.ok) throw throttled(capped.retryAfter);
          throw new HttpError(
            409,
            "email_taken",
            "An account with this email already exists",
          );
        }
        await startSession(req, res, account);
        logger.info("account registered");
        send(res, 201, account);
      },
    },

    "/api/login": {
      async POST(req, res, body) {
        check(body, ["email", "password"]);
        const email = normalizeEmail(body.email);
        if (!email)
          throw badRequest("Enter a valid email address", "invalid_email");
        const password = normalizePassword(body.password);
        if (!password) {
          throw badRequest(
            "Password must be 1 to 128 characters",
            "invalid_password",
          );
        }

        // a browser that logged in to this account before skips the email's
        // limit across all clients (throttle.js)
        const device = deviceOf(req);
        const knownDevice = device
          ? await store.isKnownDevice(device, email.normalized)
          : false;
        const allowed = await throttle.login({
          ip: req.clientKey,
          net: req.clientNet,
          email: email.normalized,
          knownDevice,
        });
        if (!allowed.ok) {
          logger.info("login throttled");
          throw throttled(allowed.retryAfter);
        }

        const found = await store.findByEmail(email.normalized);
        // unknown email: verify against a dummy hash anyway, so the answer
        // takes as long and says the same as a wrong password
        const digest = found ? found.passwordHash : await hasher.dummyHash();
        const matches = await hasher.verify(digest, password);
        if (!found || !matches) {
          logger.info("login failed");
          throw new HttpError(
            401,
            INVALID_CREDENTIALS.error,
            INVALID_CREDENTIALS.message,
          );
        }

        await throttle.succeeded({
          email: email.normalized,
          net: req.clientNet,
        });
        if (hasher.needsRehash(found.passwordHash)) {
          const fresh = await hasher.hash(password);
          await store.rehash(found.id, found.passwordHash, fresh);
        }
        const { passwordHash, ...account } = found; // eslint-disable-line no-unused-vars
        await startSession(req, res, account, { knownDevice });
        logger.info("logged in");
        send(res, 200, account);
      },
    },

    "/api/logout": {
      async POST(req, res, body) {
        check(body, []);
        const token = tokenOf(req);
        if (token) {
          await store.deleteSession(token);
          // that auth session's sockets leave their live games (4002)
          events.sessionsRevoked([sessionKey(token)], "Signed out");
        }
        send(res, 204, undefined, { "Set-Cookie": clearCookie(req) });
      },
    },

    "/api/me": {
      async GET(req, res) {
        const { account } = await requireAccount(req, res);
        send(res, 200, account);
      },
      /**
       * Delete the account (ADR 0002 section 7): needs the current password.
       * History is anonymised, the auth sessions and throttle row go, the
       * email is free again, and live games lose the member.
       */
      async DELETE(req, res, body) {
        const { account } = await requireAccount(req, res);
        check(body, ["password"]);
        const password = normalizePassword(body.password);
        if (!password)
          throw badRequest("Password is incorrect", "invalid_password");
        // the password is a guessable secret: limited per account and IP,
        // never by the email's login limits, which anyone can fill
        const allowed = await throttle.reauthenticate({
          ip: req.clientKey,
          net: req.clientNet,
          accountId: account.id,
        });
        if (!allowed.ok) throw throttled(allowed.retryAfter);
        const digest = await store.passwordHashOf(account.id);
        if (!digest || !(await hasher.verify(digest, password))) {
          throw new HttpError(
            403,
            "invalid_credentials",
            "Password is incorrect",
          );
        }

        const client = await pool.connect();
        let deleted;
        try {
          deleted = await deleteAccount(client, { id: account.id });
        } finally {
          client.release();
        }
        if (deleted) {
          // the member leaves every live game before we answer
          try {
            await events.accountDeleted({
              id: deleted.id,
              sessionKeys: deleted.sessionKeys,
            });
          } catch (error) {
            logger.error("removing a deleted account from live games failed", {
              error,
            });
          }
          logger.info("account deleted", {
            sessions: deleted.sessionKeys.length,
            anonymised: deleted.anonymised,
          });
        }
        send(res, 204, undefined, { "Set-Cookie": clearCookie(req) });
      },
      async PATCH(req, res, body) {
        const { account } = await requireAccount(req, res);
        check(body, ["displayName"]);
        const displayName = normalizeDisplayName(body.displayName);
        if (!displayName) {
          throw badRequest(
            "Display name must be 1 to 40 characters",
            "invalid_display_name",
          );
        }
        const updated = await store.setDisplayName(account.id, displayName);
        // everyone in the account's live games sees the new name at once
        if (updated) events.displayNameChanged(updated);
        send(res, 200, updated);
      },
    },

    "/api/me/export": {
      /** Everything we hold about the account, as a JSON download. */
      async GET(req, res) {
        const { account, token } = await requireAccount(req, res);
        const data = await exportAccount(pool, account.id, {
          currentSessionHash: hashToken(token),
        });
        if (!data) throw new HttpError(401, "not_logged_in", "Not logged in");
        logger.info("account exported", { games: data.games.length });
        send(res, 200, data, {
          "Content-Disposition":
            'attachment; filename="townsquare-account-data.json"',
        });
      },
    },

    "/api/me/password": {
      async POST(req, res, body) {
        const { account, token } = await requireAccount(req, res);
        check(body, ["currentPassword", "newPassword"]);
        const current = normalizePassword(body.currentPassword);
        if (!current)
          throw badRequest("Current password is incorrect", "invalid_password");
        const email = normalizeEmail(account.email).normalized;
        const fresh = normalizePassword(body.newPassword);
        const problem = fresh
          ? passwordProblem(fresh, email)
          : "Password must be 8 to 128 characters";
        if (problem) throw badRequest(problem, "invalid_password");

        // the current password is a guessable secret too: limited per
        // account and IP, never by the email's login limits
        const allowed = await throttle.reauthenticate({
          ip: req.clientKey,
          net: req.clientNet,
          accountId: account.id,
        });
        if (!allowed.ok) throw throttled(allowed.retryAfter);
        const digest = await store.passwordHashOf(account.id);
        if (!digest || !(await hasher.verify(digest, current))) {
          throw new HttpError(
            403,
            "invalid_credentials",
            "Current password is incorrect",
          );
        }

        const passwordHash = await hasher.hash(fresh);
        // this device gets a new token, so whoever may have copied the old
        // one loses it too. Its sockets move to the new auth session first,
        // while both exist, so the periodic check never sees them orphaned.
        const rotated = await store.createSession(
          account.id,
          req.headers["user-agent"],
        );
        events.sessionRotated(sessionKey(token), sessionKey(rotated));
        const revoked = await store.setPassword(account.id, passwordHash, {
          keepToken: rotated,
        });
        res.setHeader(
          "Set-Cookie",
          sessionCookie(req, rotated, SESSION_LIFETIME),
        );
        // the other devices are signed out, and leave their live games
        const old = sessionKey(token);
        events.sessionsRevoked(
          revoked.filter((key) => key !== old),
          "Password changed",
        );
        logger.info("password changed", { revoked: revoked.length });
        send(res, 204);
      },
    },
  };

  async function handle(req, res, pathname) {
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Content-Type-Options", "nosniff");
    try {
      const route = routes[pathname];
      if (!route) throw new HttpError(404, "not_found", "No such endpoint");
      const handler = Object.hasOwn(route, req.method) && route[req.method];
      if (!handler) {
        throw new HttpError(405, "method_not_allowed", "Method not allowed", {
          Allow: Object.keys(route).join(", "),
        });
      }
      let body;
      if (req.method !== "GET") {
        // CSRF: only our own pages may change anything
        if (!isAllowedOrigin(req.headers.origin)) {
          throw new HttpError(403, "forbidden_origin", "Origin not allowed");
        }
        if (!JSON_TYPE.test(String(req.headers["content-type"] || ""))) {
          throw new HttpError(
            415,
            "unsupported_media_type",
            "Content-Type must be application/json",
          );
        }
        body = parseJson(await readBody(req, maxBodyBytes));
      }
      const address = clientAddress(req, trustProxy);
      req.clientKey = clientKey(address);
      req.clientNet = clientNetwork(address);
      await handler(req, res, body);
    } catch (error) {
      for (const [name, value] of Object.entries(closeIfUnread(req))) {
        res.setHeader(name, value);
      }
      if (error instanceof HttpError) {
        send(res, error.status, error.body, error.headers);
      } else if (error instanceof HasherBusyError) {
        logger.warn("password hasher busy");
        send(
          res,
          503,
          { error: "busy", message: "Server busy, try again shortly" },
          { "Retry-After": "5" },
        );
      } else {
        logger.error("api request failed", { error });
        send(res, 500, { error: "internal", message: "Something went wrong" });
      }
    }
  }

  /**
   * The account behind a /v2 upgrade request's session cookie, or null if
   * there is no cookie or it isn't a live auth session.
   * @returns {Promise<{account: {id, email, displayName}, sessionKey: string} | null>}
   */
  async function authenticateUpgrade(req) {
    const token = tokenOf(req);
    const auth = token ? await store.authenticate(token) : null;
    return auth && { account: auth.account, sessionKey: sessionKey(token) };
  }

  return {
    available: true,
    handle,
    authenticateUpgrade,
    hasher,
    store,
    throttle,
    /** The subset of these session keys that are still live (a Set). */
    liveSessionKeys: (keys) => store.liveSessionKeys(keys),
    /** Delete expired auth sessions and stale throttle rows. */
    async sweep() {
      const sessions = await store.deleteExpiredSessions();
      const throttleRows = await throttle.sweep();
      const devices = await store.deleteStaleDevices();
      return { sessions, throttleRows, devices };
    },
  };
}

module.exports = {
  MAX_BODY_BYTES,
  SECURE_COOKIE,
  INSECURE_COOKIE,
  clientKey,
  clientNetwork,
  createAccountsApi,
  createUnavailableApi,
  readCookie,
};
