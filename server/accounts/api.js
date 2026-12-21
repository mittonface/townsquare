// The accounts HTTP API under /api/ (ADR 0002 sections 2 and 4): register,
// login, logout, me, display name, avatar and password changes. JSON only,
// except an avatar upload, whose body is the image.
//
// Security notes (the ADR has the reasoning):
// - Auth sessions are an httpOnly, Secure, SameSite=Strict, __Host- cookie
//   holding 32 random bytes; the database keeps only their SHA-256.
// - Every non-GET request needs an allowed Origin (ALLOWED_ORIGINS, as for
//   the WebSocket) and Content-Type: application/json, which a cross-site
//   form can't send without a CORS preflight; we never answer one. An
//   avatar upload needs an image/* Content-Type instead, which isn't
//   CORS-safelisted either.
// - Login answers the same 401 for an unknown email and a wrong password,
//   and verifies against a dummy hash for unknown emails so timing matches.
// - Throttling is in throttle.js.
// - Email (#331: reset links, address verification) exists only with a
//   mailer (an SMTP or SES transport; off by default, when its endpoints
//   are 404). Asking for a reset link answers the same 202, at once,
//   whatever the email: whether a verified account has it is decided, and
//   the mail sent, after the answer has gone.
const net = require("net");
const { HttpError, closeIfUnread, readBody } = require("../http");
const { createAccountStore, hashToken, sessionKey } = require("./store");
const { deleteAccount } = require("./deletion");
const { exportAccount } = require("./export");
const { createThrottle } = require("./throttle");
const { AvatarImageError, LIMITS, processAvatar } = require("./avatarImage");
const { objectNames } = require("./avatarStorage");
const { removeStoredAvatar, uploadKey } = require("./avatars");
const { isBuiltinAvatar } = require("../../engine/avatars.ts");
const { HasherBusyError, createPasswordHasher } = require("./passwords");
const {
  normalizeDisplayName,
  normalizeEmail,
  normalizePassword,
  normalizePronouns,
  passwordProblem,
  shapeProblem,
} = require("./inputs");
const { DEVICE_LIFETIME, SESSION_LIFETIME } = require("./store");
const { createEmailTokens } = require("./passwordReset");
const { emailLink, resetEmail, verifyEmail } = require("./mailer");

/** Live-game hooks (server/v2.js) for account changes; no-ops by default. */
const NO_EVENTS = {
  /** The account's display name changed: rename it in its live games. */
  displayNameChanged() {},
  /** The account's avatar changed (#150): show it in its live games. */
  avatarChanged() {},
  /** The account's pronouns changed (#307): show them in its live games. */
  pronounsChanged() {},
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
/**
 * An avatar upload's Content-Type. Only a CSRF guard (none of these is
 * CORS-safelisted): what the bytes are is decided by decoding them.
 */
const IMAGE_TYPE = /^image\/(png|jpeg|gif|webp)\s*(;.*)?$/i;
/** Avatar uploads decoded at once, across the server (CPU and memory). */
const MAX_AVATAR_JOBS = 2;
/**
 * How long an avatar upload's body may take to arrive (2 MB is under 2 s
 * at 10 Mbit/s). It is read before taking a processing slot (#159), so a
 * slow client holds only its own request, and only this long.
 */
const AVATAR_READ_TIMEOUT = 30 * 1000;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

const INVALID_CREDENTIALS = {
  error: "invalid_credentials",
  message: "Incorrect email or password",
};
/** What asking for a reset email answers, whoever the email belongs to. */
const RESET_REQUESTED = {
  message:
    "If an account has that email, we've sent it a link to reset the password.",
};
const INVALID_VERIFY_TOKEN = {
  error: "invalid_verify_token",
  message: "This confirmation link has expired or has already been used",
};
const INVALID_RESET_TOKEN = {
  error: "invalid_reset_token",
  message: "This reset link has expired or has already been used",
};
const TOO_MANY_ATTEMPTS = {
  error: "too_many_attempts",
  message: "Too many attempts. Try again later.",
};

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

/** The stored value (`builtin:<id>`, `upload:<key>`) of an API account. */
function avatarValueOf(account) {
  const avatar = account?.avatar;
  if (!avatar) return null;
  if (avatar.kind === "builtin") return `builtin:${avatar.id}`;
  const match = /^\/avatars\/([0-9a-f]{32})\.webp$/.exec(avatar.src);
  return match ? `upload:${match[1]}` : null;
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
 * @param {import("./avatarStorage").AvatarStorage | null} [options.avatarStorage]
 *   where uploaded avatars go (#150); without it uploads answer 503 and
 *   built-ins still work
 * @param {string} [options.origin] this server's id in account
 *   notifications (notify.js), so it skips its own
 * @param {object} [options.avatarLimits] **tests only**: overrides of
 *   avatarImage.js LIMITS
 * @param {number} [options.avatarReadTimeout] **tests only**: overrides
 *   AVATAR_READ_TIMEOUT
 * @param {(accountId: string) => boolean} [options.sandboxAllowed] may this
 *   account host sandbox games (#248)? Nobody by default
 * @param {ReturnType<typeof import("./mailer").createMailer>} [options.mailer]
 *   sends password-reset and verification emails (#331); without it (the
 *   default) the email endpoints don't exist
 * @param {{reset?: number, verify?: number}} [options.tokenLifetimes]
 *   **tests only**: ms the emailed links work (passwordReset.js)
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
  avatarStorage = null,
  origin,
  avatarLimits,
  avatarReadTimeout = AVATAR_READ_TIMEOUT,
  sandboxAllowed = () => false,
  mailer,
  tokenLifetimes,
}) {
  events = { ...NO_EVENTS, ...events };
  trustProxy = Math.max(0, Math.floor(trustProxy));
  hasher ??= createPasswordHasher(argon2 ? { params: argon2 } : undefined);
  const store = createAccountStore(pool, now);
  const throttle = createThrottle({ pool, now, limits });
  const emailTokens = createEmailTokens(pool, now, tokenLifetimes);
  /** Emails being prepared or sent: close() waits for them. */
  const mailJobs = new Set();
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

  let avatarJobs = 0;

  /** The account changed avatar: tell its games, then drop the old upload. */
  async function avatarSet(updated) {
    if (!updated) throw new HttpError(401, "not_logged_in", "Not logged in");
    events.avatarChanged(updated.account);
    const before = updated.previous;
    if (before && before !== avatarValueOf(updated.account)) {
      await removeStoredAvatar(avatarStorage, before, logger);
    }
    return updated.account;
  }

  /** Count a display name or avatar change (#159), or throw a 429. */
  async function countProfileEdit(account) {
    const allowed = await throttle.profileEdit({ accountId: account.id });
    if (!allowed.ok) throw throttled(allowed.retryAfter);
  }

  function check(body, fields, optional) {
    const problem = shapeProblem(body, fields, optional);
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

  /**
   * Run `work` in the background, after the answer has gone: never throws
   * (a failure is logged; the person can ask again), and close() waits for
   * it.
   */
  function background(what, work) {
    const job = (async () => {
      try {
        await work();
      } catch (error) {
        logger.error(`sending ${what} failed`, { error });
      }
    })();
    mailJobs.add(job);
    job.finally(() => mailJobs.delete(job));
  }

  /**
   * If a verified account has this email, give it a new reset token (the
   * old one stops working) and mail it the link. Nothing for an unknown or
   * unverified address: reset links go only to addresses the owner proved.
   */
  function sendResetEmail(normalizedEmail) {
    background("a password reset email", async () => {
      const issued = await emailTokens.issueReset(normalizedEmail);
      if (issued.skipped) {
        logger.info("password reset not sent", { reason: issued.skipped });
        return;
      }
      const message = resetEmail({
        siteName: mailer.siteName,
        siteUrl: mailer.siteUrl,
        link: emailLink(mailer.siteUrl, "reset", issued.token),
        minutes: Math.round(emailTokens.lifetime.reset / 60000),
      });
      await mailer.send({ to: issued.account.email, ...message });
      logger.info("password reset email sent");
    });
  }

  /**
   * Mail the account a new verification link (the old one stops working),
   * unless its address is verified already. `automatic`: on registering,
   * counted only against the server's ceiling, and skipped past it.
   */
  function sendVerifyEmail(accountId, { automatic = false } = {}) {
    background("a verification email", async () => {
      if (automatic) {
        const allowed = await throttle.verifyEmail({ accountId, automatic });
        if (!allowed.ok) {
          logger.warn("verification email skipped: sending limit reached");
          return;
        }
      }
      const issued = await emailTokens.issueVerify(accountId);
      if (!issued) return;
      const message = verifyEmail({
        siteName: mailer.siteName,
        siteUrl: mailer.siteUrl,
        link: emailLink(mailer.siteUrl, "verify", issued.token),
        hours: Math.round(emailTokens.lifetime.verify / 3600000),
      });
      await mailer.send({ to: issued.account.email, ...message });
      logger.info("verification email sent");
    });
  }

  const invalidToken = ({ error, message }) =>
    new HttpError(400, error, message);

  /** The email endpoints (#331): only with a mailer. */
  const emailRoutes = mailer
    ? {
        "/api/email": {
          /**
           * Whether this server sends email: the app shows "Forgot
           * password?" and asks unverified accounts to verify only then.
           */
          async GET(req, res) {
            send(res, 200, { enabled: true });
          },
        },
        "/api/password-reset": {
          /**
           * `{ email }`: mail a reset link, if a verified account has the
           * address. The answer is the same in every case.
           */
          async POST(req, res, body) {
            check(body, ["email"]);
            const email = normalizeEmail(body.email);
            if (!email) {
              throw badRequest("Enter a valid email address", "invalid_email");
            }
            // keyed by the email whether or not an account has it, so a
            // refusal is the same for both
            const allowed = await throttle.passwordReset({
              ip: req.clientKey,
              net: req.clientNet,
              email: email.normalized,
            });
            if (!allowed.ok) {
              logger.info("password reset throttled");
              throw throttled(allowed.retryAfter);
            }
            // answer first, the same for every email: whether a verified
            // account has it is decided afterwards, so neither the answer
            // nor its timing tells
            send(res, 202, RESET_REQUESTED);
            sendResetEmail(email.normalized);
          },
        },
        "/api/password-reset/confirm": {
          /**
           * `{ token, password }`: set a new password with a reset link's
           * token, once. Every auth session of the account ends (sockets
           * included), as with the operator's reset; nobody is signed in.
           */
          async POST(req, res, body) {
            check(body, ["token", "password"]);
            const allowed = await throttle.passwordResetConfirm({
              ip: req.clientKey,
              net: req.clientNet,
            });
            if (!allowed.ok) throw throttled(allowed.retryAfter);
            const target = await emailTokens.peekReset(body.token);
            if (!target) throw invalidToken(INVALID_RESET_TOKEN);
            const password = normalizePassword(body.password);
            const problem = password
              ? passwordProblem(password, target.email)
              : "Password must be 8 to 128 characters";
            // the token still works: the person can pick another password
            if (problem) throw badRequest(problem, "invalid_password");
            const passwordHash = await hasher.hash(password);
            const reset = await emailTokens.redeemReset(
              body.token,
              passwordHash,
            );
            if (!reset) throw invalidToken(INVALID_RESET_TOKEN);
            // every server closes the sessions' sockets when the NOTIFY
            // arrives; this one closes its own at once
            events.sessionsRevoked(reset.revoked, "Password reset");
            logger.info("password reset", { revoked: reset.revoked.length });
            const signedIn = tokenOf(req);
            send(
              res,
              204,
              undefined,
              signedIn ? { "Set-Cookie": clearCookie(req) } : {},
            );
          },
        },
        "/api/me/verify-email": {
          /** Mail the signed-in account a new verification link. */
          async POST(req, res, body) {
            const { account } = await requireAccount(req, res);
            check(body, []);
            if (account.verified) {
              send(res, 200, { verified: true });
              return;
            }
            const allowed = await throttle.verifyEmail({
              accountId: account.id,
            });
            if (!allowed.ok) throw throttled(allowed.retryAfter);
            send(res, 202, { verified: false });
            sendVerifyEmail(account.id);
          },
        },
        "/api/verify-email/confirm": {
          /**
           * `{ token }`: mark the address a verification link was mailed to
           * as verified. No sign-in needed: the link may be opened in
           * another browser.
           */
          async POST(req, res, body) {
            check(body, ["token"]);
            const allowed = await throttle.verifyConfirm({
              ip: req.clientKey,
              net: req.clientNet,
            });
            if (!allowed.ok) throw throttled(allowed.retryAfter);
            const accountId = await emailTokens.redeemVerify(body.token);
            if (!accountId) throw invalidToken(INVALID_VERIFY_TOKEN);
            logger.info("email verified");
            send(res, 200, { verified: true });
          },
        },
      }
    : {};

  const routes = {
    ...emailRoutes,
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
        // ask the new account to confirm its address (#331)
        if (mailer) sendVerifyEmail(account.id, { automatic: true });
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

    // whether this account may host sandbox games (#248): the app shows
    // "Host a sandbox game" only then; the server checks again on joining
    "/api/sandbox": {
      async GET(req, res) {
        const { account } = await requireAccount(req, res);
        send(res, 200, { allowed: sandboxAllowed(account.id) });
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
          deleted = await deleteAccount(client, { id: account.id }, { origin });
        } finally {
          client.release();
        }
        if (deleted) {
          // the uploaded avatar goes too (#150)
          await removeStoredAvatar(avatarStorage, deleted.avatar, logger);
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
      /**
       * Change the display name and/or pronouns (#307): any non-empty
       * subset of `{ displayName, pronouns }`; pronouns "" clears them.
       * One profile edit, however many fields.
       */
      async PATCH(req, res, body) {
        const { account } = await requireAccount(req, res);
        check(body, [], ["displayName", "pronouns"]);
        const changes = {};
        if (body.displayName !== undefined) {
          changes.displayName = normalizeDisplayName(body.displayName);
          if (!changes.displayName) {
            throw badRequest(
              "Display name must be 1 to 40 characters",
              "invalid_display_name",
            );
          }
        }
        if (body.pronouns !== undefined) {
          changes.pronouns = normalizePronouns(body.pronouns);
          if (changes.pronouns === null) {
            throw badRequest(
              "Pronouns must be at most 40 characters",
              "invalid_pronouns",
            );
          }
        }
        await countProfileEdit(account);
        const updated = await store.setProfile(account.id, changes);
        if (!updated) {
          throw new HttpError(401, "not_logged_in", "Not logged in");
        }
        // everyone in the account's live games sees the change at once
        const { account: now, previous } = updated;
        if (now.displayName !== previous.displayName) {
          events.displayNameChanged(now);
        }
        if (now.pronouns !== previous.pronouns) events.pronounsChanged(now);
        send(res, 200, now);
      },
    },

    "/api/me/avatar": {
      /**
       * Upload an avatar (#150): the body is the image itself (PNG, JPEG,
       * GIF or WebP, at most 2 MB). It is decoded, cropped square, re-encoded
       * as WebP and stored under a content-hashed key.
       */
      POST: Object.assign(
        async function upload(req, res) {
          const { account } = await requireAccount(req, res);
          if (!avatarStorage) {
            throw new HttpError(
              503,
              "avatars_unavailable",
              "Uploading avatars isn't available on this server",
            );
          }
          const allowed = await throttle.avatarUpload({
            accountId: account.id,
          });
          if (!allowed.ok) throw throttled(allowed.retryAfter);
          // the whole body first: a processing slot is held only while the
          // image is processed, never while a slow client sends it (#159)
          let input;
          try {
            const limit = avatarLimits?.maxBytes ?? LIMITS.maxBytes;
            input = await readBody(req, limit, avatarReadTimeout);
          } catch (error) {
            if (error instanceof HttpError && error.status === 413) {
              throw new HttpError(
                413,
                "too_large",
                "Images must be 2 MB or smaller",
                error.headers,
              );
            }
            throw error;
          }
          if (avatarJobs >= MAX_AVATAR_JOBS) {
            throw new HttpError(503, "busy", "Server busy, try again shortly", {
              "Retry-After": "5",
            });
          }
          avatarJobs += 1;
          let encoded;
          try {
            encoded = await processAvatar(input, avatarLimits);
          } catch (error) {
            if (error instanceof AvatarImageError) {
              throw new HttpError(
                error.code === "too_large" ? 413 : 400,
                error.code,
                error.message,
              );
            }
            throw error;
          } finally {
            avatarJobs -= 1;
          }
          const key = uploadKey(account.id, encoded.image);
          const [imageName, stillName] = objectNames(key);
          // the still first: a client that sees the account has both
          await avatarStorage.put(stillName, encoded.still);
          await avatarStorage.put(imageName, encoded.image);
          const updated = await avatarSet(
            await store.setAvatar(account.id, `upload:${key}`),
          );
          logger.info("avatar uploaded", {
            animated: encoded.animated,
            frames: encoded.frames,
            bytes: encoded.image.length,
          });
          send(res, 200, updated);
        },
        { body: "image" },
      ),
      /** Choose a built-in avatar: `{ "builtin": "<id>" }`. */
      async PUT(req, res, body) {
        const { account } = await requireAccount(req, res);
        check(body, ["builtin"]);
        if (!isBuiltinAvatar(body.builtin)) {
          throw badRequest("No such built-in avatar", "invalid_avatar");
        }
        await countProfileEdit(account);
        const updated = await avatarSet(
          await store.setAvatar(account.id, `builtin:${body.builtin}`),
        );
        send(res, 200, updated);
      },
      /** Remove the avatar: back to the default. */
      async DELETE(req, res, body) {
        const { account } = await requireAccount(req, res);
        check(body, []);
        await countProfileEdit(account);
        const updated = await avatarSet(
          await store.setAvatar(account.id, null),
        );
        send(res, 200, updated);
      },
    },

    "/api/me/export": {
      /** Everything we hold about the account, as a JSON download. */
      async GET(req, res) {
        const { account, token } = await requireAccount(req, res);
        const data = await exportAccount(pool, account.id, {
          currentSessionHash: hashToken(token),
          avatarStorage,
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
        const type = String(req.headers["content-type"] || "");
        if (handler.body === "image") {
          // the handler reads the body itself, once it knows who is asking
          if (!IMAGE_TYPE.test(type)) {
            throw new HttpError(
              415,
              "unsupported_media_type",
              "Content-Type must be image/png, image/jpeg, image/gif or image/webp",
            );
          }
        } else if (!JSON_TYPE.test(type)) {
          throw new HttpError(
            415,
            "unsupported_media_type",
            "Content-Type must be application/json",
          );
        }
        if (handler.body !== "image") {
          body = parseJson(await readBody(req, maxBodyBytes));
        }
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
    /** Reset emails still being looked up or sent (close() waits). */
    idle: () => Promise.all([...mailJobs]),
    /** Delete expired auth sessions, reset tokens and stale throttle rows. */
    async sweep() {
      const sessions = await store.deleteExpiredSessions();
      const throttleRows = await throttle.sweep();
      const devices = await store.deleteStaleDevices();
      const emailTokenRows = await emailTokens.sweep();
      return { sessions, throttleRows, devices, emailTokens: emailTokenRows };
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
