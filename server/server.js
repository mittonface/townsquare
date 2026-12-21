const crypto = require("crypto");
const http = require("http");
const https = require("https");
const { pipeline } = require("stream");
const { URL } = require("url");
const WebSocket = require("ws");
const client = require("prom-client");
const { createOriginCheck, parseV2Url } = require("./validation");
const { createLogger } = require("./logger");
const { createMemoryStore } = require("./sessions");
const { createPool } = require("./db");
const { migrate } = require("./db/migrate");
const { createPostgresStore } = require("./db/sessions");
const { createHub } = require("./v2");
const { sandboxAllowList } = require("./hub/sandbox");
const { createScheduler } = require("./scheduler");
const { createVoice, isCamera } = require("./voice");
const { HttpError, allowMethods, readBody } = require("./http");
const { createHistoryWriter } = require("./history/writer");
const { createAccountsApi, createUnavailableApi } = require("./accounts/api");
const { createMailer } = require("./accounts/mailer");
const { storedSessionsOf } = require("./accounts/deletion");
const { listenForAccountEvents } = require("./accounts/notify");
const { createTokenBucket } = require("./tokenBucket");
const { createStaticSite } = require("./static");
const { createRequestDiagnostics } = require("./diagnostics");
const {
  CACHE_CONTROL: AVATAR_CACHE_CONTROL,
  CONTENT_TYPE: AVATAR_CONTENT_TYPE,
  NAME_PATTERN: AVATAR_NAME_PATTERN,
  createAvatarStorage,
} = require("./accounts/avatarStorage");

/** Uploaded avatars, served from their storage (#150, #391). */
const AVATAR_PATH = "/avatars/";
/** Where LiveKit posts its webhooks (server/README.md, "Voice"). */
const VOICE_WEBHOOK_PATH = "/livekit/webhook";
const WEBHOOK_MAX_BYTES = 64 * 1024;

const DEFAULTS = {
  port: 8001,
  pingInterval: 30 * 1000,
  maxPayload: 1024 * 1024,
  rateLimit: { burst: 100, perSecond: 10 },
  shutdownTimeout: 10 * 1000,
  sessionTtl: 10 * 60 * 1000,
  storytellerGrace: 5 * 60 * 1000,
  sweepInterval: 60 * 60 * 1000,
  sweepInitialDelay: 60 * 1000,
  sessionSweepInterval: 30 * 1000,
  startupGrace: 2 * 60 * 1000,
  endedSessionMemory: 7 * 24 * 60 * 60 * 1000,
};

// Application close codes: the engine protocol's, the one list (#160). The
// client stops on SIGNED_OUT, NOT_STORYTELLER, ACCOUNT_DELETED and
// SESSION_ENDED and shows the reason; it reconnects on anything else except
// 1000 (a normal close). 4001 was the old relay's duplicate host and is not
// reused.
const { CLOSE_CODES } = require("../engine/protocol.ts");

function noop() {}

/** Resolve once `promise` settles or `ms` have passed, whichever is first. */
function settled(promise, ms) {
  let timer;
  return Promise.race([
    promise.then(noop, noop),
    new Promise((resolve) => (timer = setTimeout(resolve, ms))),
  ]).finally(() => clearTimeout(timer));
}

/** Constant-time check of an "Authorization: Bearer <token>" header. */
function isAuthorized(header, token) {
  const digest = (value) => crypto.createHash("sha256").update(value).digest();
  return crypto.timingSafeEqual(
    digest(String(header || "")),
    digest(`Bearer ${token}`),
  );
}

/**
 * Create and start the live session server.
 *
 * @param {object} [options]
 * @param {number} [options.port=8001] port to listen on; 0 picks a free one
 * @param {{cert, key}} [options.tls] serve wss:// with these; plain ws:// if unset
 * @param {string[]} [options.allowedOrigins] hostname patterns like
 *   "play.example.com" or "*.example.org"; see validation.js for the default
 * @param {number} [options.maxPayload=1048576] largest accepted message in
 *   bytes; bigger ones close the socket with 1009
 * @param {number} [options.pingInterval=30000] heartbeat interval in ms
 * @param {{burst: number, perSecond: number}} [options.rateLimit] per-socket
 *   token bucket; a socket that runs dry is closed with 4003
 * @param {{token: string}} [options.metrics] serve Prometheus metrics at
 *   /metrics to requests with "Authorization: Bearer <token>"; off if unset
 * @param {object} [options.logger] { debug, info, warn, error }, each
 *   (msg, fields); defaults to JSON lines on stdout at level "info"
 * @param {number} [options.sessionTtl=600000] ms with nobody at all
 *   connected after which a live session closes for good (#145)
 * @param {number} [options.sessionSweepInterval=30000] ms between checks
 *   for sessions to close
 * @param {number} [options.startupGrace=120000] ms after start during which
 *   no session closes, so clients can reconnect after a restart
 * @param {number} [options.endedSessionMemory=604800000] ms a closed
 *   session's name keeps answering "session ended" before it can be used
 *   again
 * @param {() => number} [options.now] **tests only**: the clock for
 *   closing sessions, the per-socket rate limit and the hub's other
 *   timestamps
 * @param {number} [options.storytellerGrace=300000] ms with no storyteller
 *   connected before anyone in the session may claim the role
 * @param {{setTimeout: Function, clearTimeout: Function}} [options.timers]
 *   **tests only**: the clock of the hub's timers (vote clock, storyteller
 *   grace, voice exits). Background jobs use real timers
 * @param {number} [options.sweepInitialDelay=60000] ms after start before
 *   the first hourly sweep (#156), so it runs even if deploys come more
 *   often than hourly
 * @param {string} [options.databaseUrl] Postgres connection string: migrate
 *   the database on start and keep sessions in it
 * @param {{burst: number, perSecond: number}} [options.chatRateLimit]
 *   chat messages per member (v2.js); refused past it
 * @param {{write: Function}} [options.history] **tests only**: replaces the
 *   database history writer (server/history/writer.js)
 * @param {import("./sessions").SessionStore} [options.store] where sessions
 *   are saved; overrides databaseUrl. In memory if neither is set
 * @param {number} [options.sweepInterval=3600000] ms between sweeps of
 *   expired auth sessions, login throttling and old ended session names
 * @param {object} [options.accounts] options for the accounts API
 *   (server/accounts/api.js): `now`, `hasher`, `argon2`, `limits`,
 *   `insecureCookies`, `trustProxy`, `maxBodyBytes`. The API needs
 *   `databaseUrl`; without it every /api endpoint answers 503
 * @param {(req) => Promise<{account: {id: string, displayName: string},
 *   sessionKey: string} | null>} [options.authenticate] **tests only**:
 *   replaces the session-cookie lookup of /v2 upgrades, so protocol tests
 *   can run without a database. Production never sets it
 * @param {string | string[]} [options.sandboxAccounts] the accounts that
 *   may host sandbox games with bots (#248): ids, or "*" for anyone
 *   (development). Nobody without it
 * @param {{url: string, apiKey: string, apiSecret: string}} [options.voice]
 *   LiveKit, for voice (#38, server/voice); voice is off without it
 * @param {object} [options.voiceClient] **tests only**: replaces
 *   createVoice(options.voice), e.g. with a fake RoomService
 * @param {number} [options.voiceSweepMs=20000] ms between checks of every
 *   voice room's participants against the games
 * @param {number} [options.voiceStartupGrace=120000] **tests only**: ms
 *   after start during which the sweep and webhook remove nobody
 * @param {{bucket?: string, region?: string, endpoint?: string,
 *   forcePathStyle?: boolean, dir?: string}} [options.avatars] where
 *   uploaded avatars are kept (#150, server/accounts/avatarStorage.js): an
 *   S3 bucket (AWS or S3-compatible), or a local directory, either of which
 *   this server then serves at /avatars/ (#391). Uploads are off without
 *   either
 * @param {{dir: string, https: boolean}} [options.staticSite] serve the
 *   built app from `dir` (STATIC_DIR, #323) with an SPA fallback and the
 *   security headers (server/static.js); `https` when the page is served
 *   over HTTPS, here or by a proxy in front. Off if unset: the server's own
 *   paths only
 * @param {import("./accounts/avatarStorage").AvatarStorage} [options.avatarStorage]
 *   **tests only**: replaces createAvatarStorage(options.avatars)
 * @param {object} [options.mail] SMTP settings for password-reset emails
 *   (#331, config.js mailConfig); off without them, when the reset
 *   endpoints don't exist
 * @param {{sendMail: Function}} [options.mailTransport] **tests only**:
 *   replaces the SMTP transport of options.mail
 * @returns {Promise<{port: number, close: () => Promise<void>,
 *   sweepSessions: () => Promise<void>}>} `sweepSessions` runs one check for
 *   sessions to close now (it also runs every `sessionSweepInterval`)
 */
async function createServer(options = {}) {
  const {
    port,
    tls,
    allowedOrigins,
    maxPayload,
    pingInterval,
    rateLimit,
    shutdownTimeout,
    sessionTtl,
    storytellerGrace,
    sweepInterval,
    sweepInitialDelay,
    sessionSweepInterval,
    startupGrace,
    endedSessionMemory,
  } = {
    ...DEFAULTS,
    ...Object.fromEntries(
      Object.entries(options).filter(([, v]) => v !== undefined),
    ),
  };
  const logger = options.logger || createLogger();
  const now = options.now ?? Date.now;

  // the database (migrated first), if any; the session store: given,
  // Postgres or in memory
  let store = options.store;
  let pool;
  if (options.databaseUrl) {
    pool = createPool(options.databaseUrl, { logger });
    try {
      await migrate(pool, { logger });
    } catch (error) {
      await pool.end();
      throw error;
    }
    store ??= createPostgresStore(pool, { now });
  }
  logger.info("session store", {
    store: options.store ? "custom" : pool ? "postgres" : "memory",
  });
  store = store || createMemoryStore({ now });
  // the URL only: never the key or secret
  logger.info(
    "voice",
    options.voice ? { livekit: options.voice.url } : { enabled: false },
  );

  const register = new client.Registry();
  register.setDefaultLabels({ app: "clocktower-online" });

  let shuttingDown = false;
  /**
   * Account deletions in progress: close() waits for them before closing
   * the pool (#155), as it does for background jobs (jobs.idle()).
   */
  const pending = new Set();
  function track(promise) {
    pending.add(promise);
    const done = () => pending.delete(promise);
    promise.then(done, done);
    return promise;
  }
  const server = tls ? https.createServer(tls) : http.createServer();
  const isAllowedOrigin = createOriginCheck(allowedOrigins);
  // warns once about a proxy TRUST_PROXY doesn't count, or the site's own
  // origin missing from ALLOWED_ORIGINS (#326)
  const diagnose = createRequestDiagnostics({
    trustProxy: options.accounts?.trustProxy ?? 0,
    isAllowedOrigin,
    logger,
  });
  const site = options.staticSite
    ? createStaticSite({
        ...options.staticSite,
        allowedOrigins,
        voiceUrl: options.voice?.url,
      })
    : null;
  logger.info("static site", site ? { dir: site.dir } : { enabled: false });
  const avatarStorage =
    options.avatarStorage ?? createAvatarStorage(options.avatars);
  logger.info("avatars", { storage: avatarStorage?.kind ?? "none" });
  // the accounts that may host sandbox games (#248): SANDBOX_ACCOUNTS
  const sandboxAllowed = sandboxAllowList(options.sandboxAccounts);
  // this server in account notifications: it skips the ones it sent (#157)
  const origin = crypto.randomUUID();
  // password-reset emails (#331): only with SMTP settings, and accounts
  const mailer =
    pool && options.mail
      ? createMailer(options.mail, { transport: options.mailTransport })
      : undefined;
  logger.info(
    "reset emails",
    mailer
      ? { smtp: `${options.mail.host}:${options.mail.port}` }
      : { enabled: false },
  );
  const accounts = pool
    ? createAccountsApi({
        ...options.accounts,
        sandboxAllowed,
        origin,
        pool,
        isAllowedOrigin,
        logger,
        avatarStorage,
        mailer,
        // account changes reach live games (the hub is created below)
        events: {
          displayNameChanged: (account) => hub.renameAccount(account),
          avatarChanged: (account) => hub.setAccountAvatar(account),
          pronounsChanged: (account) => hub.setAccountPronouns(account),
          sessionsRevoked: (keys, reason) => hub.revokeSessions(keys, reason),
          sessionRotated: (from, to) => hub.moveSession(from, to),
          accountDeleted: (deleted) => removeDeletedAccount(deleted),
        },
      })
    : createUnavailableApi();
  logger.info("accounts", { enabled: !!pool });
  // who a /v2 upgrade is: the account behind its session cookie
  const authenticate =
    options.authenticate ??
    (accounts.available ? (req) => accounts.authenticateUpgrade(req) : null);
  const wss = new WebSocket.Server({
    server,
    maxPayload,
    verifyClient: (info, done) => {
      diagnose(info.req);
      // cookies are ambient: the Origin check is what stops another site's
      // page from opening a socket as the signed-in user
      if (!isAllowedOrigin(info.origin)) return done(false, 401);
      // the engine protocol: /v2/<session>. Anything else, including the
      // old relay's /<channel>/<playerId>, is refused.
      const target = parseV2Url(info.req.url);
      if (!target) return done(false, 400);
      // live games need accounts, and so a database
      if (!authenticate) return done(false, 503);
      authenticate(info.req).then(
        (auth) => {
          if (!auth) {
            logger.info("rejected upgrade", { reason: "not signed in" });
            return done(false, 401);
          }
          if (shuttingDown) return done(false, 503);
          info.req.session = target.session;
          info.req.auth = auth;
          done(true);
        },
        (error) => {
          logger.error("authenticating an upgrade failed", { error });
          done(false, 500);
        },
      );
    },
  });

  function heartbeat() {
    this.isAlive = true;
  }

  // metrics
  const metrics = {
    players_concurrent: new client.Gauge({
      name: "players_concurrent",
      help: "Concurrent Players",
      registers: [register],
      collect() {
        this.set(wss.clients.size);
      },
    }),
    messages_incoming: new client.Counter({
      name: "messages_incoming",
      help: "Incoming messages",
      registers: [register],
    }),
    messages_outgoing: new client.Counter({
      name: "messages_outgoing",
      help: "Outgoing messages",
      registers: [register],
    }),
    bytes_outgoing: new client.Counter({
      name: "bytes_outgoing",
      help: "Bytes sent over game websockets, by message type (#257)",
      labelNames: ["type"],
      registers: [register],
    }),
    connection_terminated_spam: new client.Counter({
      name: "connection_terminated_spam",
      help: "Terminated connection due to message spam",
      registers: [register],
    }),
    connection_terminated_timeout: new client.Counter({
      name: "connection_terminated_timeout",
      help: "Terminated connection due to timeout",
      registers: [register],
    }),
    connection_terminated_backlog: new client.Counter({
      name: "connection_terminated_backlog",
      help: "Terminated connection too far behind in reading (#158)",
      registers: [register],
    }),
    connection_refused_sockets: new client.Counter({
      name: "connection_refused_sockets",
      help: "Connections refused: the account has too many open (#158)",
      registers: [register],
    }),
    sessions_concurrent: new client.Gauge({
      name: "sessions_concurrent",
      help: "Sessions held in memory",
      registers: [register],
      collect() {
        this.set(hub.size);
      },
    }),
    commands_applied: new client.Counter({
      name: "commands_applied",
      help: "Engine commands applied",
      registers: [register],
    }),
    history_games_written: new client.Counter({
      name: "history_games_written",
      help: "Finished games written to history",
      registers: [register],
    }),
    chat_history_failures: new client.Counter({
      name: "chat_history_failures",
      help: "Chat messages (or removals) that could not be recorded in history",
      registers: [register],
    }),
    voice_remove_failures: new client.Counter({
      name: "voice_remove_failures",
      help: "Removals from a voice room that failed, after a retry",
      registers: [register],
    }),
    voice_camera_failures: new client.Counter({
      name: "voice_camera_failures",
      help: "Camera permission changes in a voice room that failed, after a retry",
      registers: [register],
    }),
    history_write_failures: new client.Counter({
      name: "history_write_failures",
      help: "Finished games whose history could not be written",
      registers: [register],
    }),
    session_writes: new client.Counter({
      name: "session_writes",
      help: "Live session states written to the store (coalesced, #157)",
      registers: [register],
    }),
    session_write_failures: new client.Counter({
      name: "session_write_failures",
      help: "Live session writes that failed (the next change writes again)",
      registers: [register],
    }),
    commands_rejected: new client.Counter({
      name: "commands_rejected",
      help: "Engine commands rejected",
      registers: [register],
    }),
    internal_errors: new client.Counter({
      name: "internal_errors",
      help: "Bugs caught instead of crashing the server, by where (#154)",
      labelNames: ["where"],
      registers: [register],
    }),
    background_job_duration_seconds: new client.Histogram({
      name: "background_job_duration_seconds",
      help: "How long each run of a background job took (#156)",
      labelNames: ["job"],
      buckets: [0.001, 0.01, 0.1, 0.5, 1, 5, 30],
      registers: [register],
    }),
    background_job_failures: new client.Counter({
      name: "background_job_failures",
      help: "Background job runs that failed (#156)",
      labelNames: ["job"],
      registers: [register],
    }),
  };

  const hubVoice = options.voice
    ? options.voiceClient ?? createVoice(options.voice)
    : null;
  const hub = createHub({
    store,
    now,
    sessionTtl,
    startupGrace,
    storytellerGrace,
    timers: options.timers,
    // LiveKit tokens (#38); none without LIVEKIT_* (config.js)
    voice: hubVoice,
    // **tests only**: how long before a disconnected member leaves voice,
    // and the wait before retrying a failed removal
    voiceGrace: options.voiceGrace,
    voiceRetryMs: options.voiceRetryMs,
    voiceStartupGrace: options.voiceStartupGrace,
    // per member, on top of the per-socket limit (#112); tests make it small
    chatRateLimit: options.chatRateLimit,
    // who may host sandbox games and drive their bots (#248)
    sandboxAllowed,
    logger,
    // finished games are recorded in the database; memory mode has none
    history: options.history ?? (pool ? createHistoryWriter(pool) : null),
    count: {
      historyWritten: () => metrics.history_games_written.inc(),
      historyFailed: () => metrics.history_write_failures.inc(),
      sessionWritten: () => metrics.session_writes.inc(),
      sessionWriteFailed: () => metrics.session_write_failures.inc(),
      outgoing: () => metrics.messages_outgoing.inc(),
      // the payload as sent: its text is measured, never serialised again
      sentBytes: (type, text) =>
        metrics.bytes_outgoing.inc({ type }, Buffer.byteLength(text)),
      applied: () => metrics.commands_applied.inc(),
      // called by the hub but never defined until #160
      chatFailed: () => metrics.chat_history_failures.inc(),
      voiceRemoveFailed: () => metrics.voice_remove_failures.inc(),
      voiceCameraFailed: () => metrics.voice_camera_failures.inc(),
      rejected: () => metrics.commands_rejected.inc(),
      failed: (where) => metrics.internal_errors.inc({ where }),
      terminatedBacklog: () => metrics.connection_terminated_backlog.inc(),
      refusedSockets: () => metrics.connection_refused_sockets.inc(),
    },
  });

  /**
   * A deleted account (DELETE /api/me, or the operator tool via NOTIFY)
   * leaves every live game: its auth sessions' sockets close, and its member
   * is removed from loaded sessions and stored ones it is in.
   */
  async function removeDeletedAccount({ id, sessionKeys }) {
    const stored = await storedSessionsOf(pool, id);
    // closes the account's sockets at once (4006), then removes the member
    const removed = hub.removeAccount(id, stored);
    // and an upgrade racing the deletion is closed when it connects
    hub.revokeSessions(sessionKeys, "Account deleted");
    await removed;
  }
  // deletions and revoked sessions from other processes (the operator tool)
  const accountEvents = pool
    ? await listenForAccountEvents(
        pool,
        {
          onDeleted: (deleted) =>
            track(
              removeDeletedAccount(deleted).catch((error) =>
                logger.error("removing a deleted account failed", { error }),
              ),
            ),
          onRevoked: (keys, reason) => hub.revokeSessions(keys, reason),
          origin,
        },
        logger,
      )
    : null;

  /**
   * Start the heartbeat and the per-socket rate limit. `onText` gets each
   * text message that passes; binary messages and messages that arrive while
   * the socket is closing are dropped.
   */
  function watch(ws, fields, onText) {
    ws.isAlive = true;
    const bucket = createTokenBucket(
      { ...DEFAULTS.rateLimit, ...rateLimit },
      now,
    );
    ws.ping(noop);
    ws.on("pong", heartbeat);
    ws.on("message", function incoming(data, isBinary) {
      // ignore anything that arrives after we started closing the socket
      if (ws.readyState !== WebSocket.OPEN) return;
      metrics.messages_incoming.inc();
      if (!bucket.take()) {
        logger.info("rate limited", fields);
        ws.close(CLOSE_CODES.RATE_LIMITED, "Too many messages");
        metrics.connection_terminated_spam.inc();
        return;
      }
      if (isBinary) {
        logger.debug("dropped invalid message", {
          ...fields,
          bytes: data.length,
        });
        return;
      }
      onText(data.toString());
    });
  }

  // a new client connects to /v2/<session>: the engine protocol (server/v2.js)
  wss.on("connection", function connection(ws, req) {
    const { session } = req;
    const fields = { session };
    ws.on("error", (error) => {
      logger.warn("socket error", { ...fields, error });
    });
    hub.connection(ws, session, req.auth);
    ws.on("close", (code) => {
      hub.disconnect(ws);
      logger.info("disconnected", { ...fields, code });
    });
    logger.info("connected", { ...fields, clients: wss.clients.size });
    watch(ws, fields, (text) => hub.message(ws, text));
  });

  // ------------------------------------------- background jobs (#156)
  //
  // One scheduler (server/scheduler.js): no job overlaps itself, failures
  // are logged and the job keeps its schedule, durations go to
  // background_job_duration_seconds, and close() waits for runs in
  // progress before closing the database.
  const jobs = createScheduler({
    logger,
    observe: (job, ms, ok) => {
      metrics.background_job_duration_seconds.observe({ job }, ms / 1000);
      if (!ok) metrics.background_job_failures.inc({ job });
    },
  });

  // ping every client; one that didn't answer the last ping is gone
  jobs.every("heartbeat", pingInterval, () => {
    wss.clients.forEach(function each(ws) {
      if (ws.isAlive === false) {
        metrics.connection_terminated_timeout.inc();
        logger.info("heartbeat timeout", { session: ws.session });
        return ws.terminate();
      }
      ws.isAlive = false;
      ws.ping(noop);
    });
  });

  /**
   * Close the sockets whose auth session has ended without the server being
   * told: expired while open, or deleted by another process whose NOTIFY
   * was lost. One query for every open auth session, as often as the
   * heartbeat. Only for the real cookie authentication (tests' stand-in
   * keys aren't in the database).
   */
  if (accounts.available && !options.authenticate) {
    jobs.every("auth sessions", pingInterval, async () => {
      const keys = hub.authSessionKeys();
      if (keys.length === 0) return;
      const live = await accounts.liveSessionKeys(keys);
      const ended = keys.filter((key) => !live.has(key));
      if (ended.length) hub.revokeSessions(ended, "Signed out");
    });
  }

  // expired auth sessions, stale login throttling, and the names of
  // sessions that closed long enough ago to be used again. Also shortly
  // after start: with deploys more often than hourly it would never run
  jobs.every(
    "hourly sweep",
    sweepInterval,
    () =>
      Promise.all([
        accounts.sweep().catch((error) => {
          logger.error("sweeping accounts failed", { error });
        }),
        store.forgetEnded?.(now() - endedSessionMemory).then(
          (forgotten) => {
            if (forgotten) {
              logger.info("ended sessions forgotten", { forgotten });
            }
          },
          (error) =>
            logger.error("forgetting ended sessions failed", { error }),
        ),
      ]),
    { initialDelay: Math.min(sweepInitialDelay, sweepInterval) },
  );

  // close sessions nobody has been connected to for sessionTtl (#145)
  const sweepSessions = () =>
    hub.sweepSessions().catch((error) => {
      logger.error("sweeping sessions failed", { error });
    });
  jobs.every("session sweep", sessionSweepInterval, sweepSessions);

  // the backstop for missed webhooks: every voiceSweepMs, check every voice
  // room's participants against the games
  if (hubVoice) {
    jobs.every("voice sweep", options.voiceSweepMs ?? 20 * 1000, () =>
      hub.sweepVoice().catch((error) => {
        logger.warn("voice sweep failed", { error });
      }),
    );
  }

  /**
   * LiveKit's webhook (POST, signed with our API key and secret): a
   * participant who joins a voice room is checked against the game at once
   * (hub.voiceParticipantJoined), and so is a camera someone publishes
   * (hub.voiceTrackPublished, #129). Anything unsigned or badly signed: 401.
   */
  function voiceWebhook(req, res) {
    if (!allowMethods(req, res, ["POST"])) return;
    readBody(req, WEBHOOK_MAX_BYTES)
      .then((buffer) =>
        hubVoice.receiveWebhook(
          buffer.toString("utf8"),
          req.headers.authorization,
        ),
      )
      .then(
        (event) => {
          const room = event.room?.name;
          const identity = event.participant?.identity;
          if (event.event === "participant_joined") {
            const permission = event.participant?.permission;
            hub.voiceParticipantJoined(room, identity, {
              // unknown (undefined) if the event doesn't say
              cameraAllowed: permission
                ? (permission.canPublishSources ?? []).some(isCamera)
                : undefined,
              camera: (event.participant?.tracks ?? []).some((t) =>
                isCamera(t.source),
              ),
            });
          } else if (event.event === "track_published") {
            hub.voiceTrackPublished(room, identity, {
              camera: isCamera(event.track?.source),
            });
          }
          res.statusCode = 200;
          res.end();
        },
        (error) => {
          if (res.headersSent) return;
          if (error instanceof HttpError) {
            // too large: the connection closes, unread
            res.statusCode = error.status;
            for (const [name, value] of Object.entries(error.headers)) {
              res.setHeader(name, value);
            }
          } else {
            logger.warn("rejected a voice webhook", { error });
            res.statusCode = 401;
          }
          res.end();
        },
      );
  }

  // HTTP endpoints: the accounts API, /healthz, /metrics when a token is
  // configured, and the app itself with STATIC_DIR
  const metricsToken = options.metrics && options.metrics.token;
  server.on("request", (req, res) => {
    diagnose(req);
    // as CloudFront adds them to every response (cdn.tf); a handler may
    // override one (an avatar's CSP)
    if (site) {
      for (const [name, value] of Object.entries(site.headers)) {
        res.setHeader(name, value);
      }
    }
    let pathname;
    try {
      ({ pathname } = new URL(req.url, "http://localhost/"));
    } catch {
      res.statusCode = 400;
      res.end();
      return;
    }
    if (pathname === "/api" || pathname.startsWith("/api/")) {
      accounts.handle(req, res, pathname).catch((error) => {
        logger.error("api request failed", { error });
        res.destroy();
      });
    } else if (pathname.startsWith(AVATAR_PATH) && avatarStorage) {
      serveAvatar(req, res, pathname.slice(AVATAR_PATH.length));
    } else if (pathname === VOICE_WEBHOOK_PATH && hubVoice) {
      voiceWebhook(req, res);
    } else if (pathname === "/healthz") {
      res.statusCode = shuttingDown ? 503 : 200;
      res.setHeader("Content-Type", "application/json");
      res.end(
        JSON.stringify({ status: shuttingDown ? "shutting down" : "ok" }),
      );
    } else if (pathname === "/metrics" && metricsToken) {
      if (!isAuthorized(req.headers.authorization, metricsToken)) {
        res.statusCode = 401;
        res.setHeader("WWW-Authenticate", "Bearer");
        res.end();
        return;
      }
      register.metrics().then(
        (out) => {
          res.setHeader("Content-Type", register.contentType);
          res.end(out);
        },
        (error) => {
          logger.error("collecting metrics failed", { error });
          res.statusCode = 500;
          res.end();
        },
      );
    } else if (site && !site.isReserved(pathname)) {
      // never the server's own paths: /api/nope stays a 404, not the app
      site.handle(req, res, pathname);
    } else {
      res.statusCode = 404;
      res.end();
    }
  });

  /**
   * An uploaded avatar, streamed from its storage: a local directory, or an
   * S3 bucket off AWS (#391; in production CloudFront serves /avatars/*
   * from the bucket and never sends them here). Only content-hashed names
   * (`<32 hex>.webp`, `<32 hex>-still.webp`) are looked up, under the
   * avatar directory or the bucket's `avatars/` prefix; anything else,
   * `..` and encoded slashes included, is a 404 before storage is asked.
   * The type is always WebP, whatever the store says, and the content never
   * changes, so it can be cached for ever.
   */
  function serveAvatar(req, res, name) {
    if (!allowMethods(req, res, ["GET", "HEAD"])) return;
    res.setHeader("X-Content-Type-Options", "nosniff");
    if (!AVATAR_NAME_PATTERN.test(name)) {
      res.statusCode = 404;
      res.end();
      return;
    }
    const head = req.method === "HEAD";
    avatarStorage.open(name, { head }).then(
      (object) => {
        if (!object) {
          res.statusCode = 404;
          res.end();
          return;
        }
        res.setHeader("Content-Type", AVATAR_CONTENT_TYPE);
        res.setHeader("Cache-Control", AVATAR_CACHE_CONTROL);
        res.setHeader("Content-Security-Policy", "default-src 'none'");
        if (object.length !== undefined) {
          res.setHeader("Content-Length", object.length);
        }
        if (object.etag) res.setHeader("ETag", object.etag);
        if (object.lastModified) {
          res.setHeader("Last-Modified", object.lastModified.toUTCString());
        }
        if (head || !object.body) {
          object.body?.destroy?.();
          res.end();
          return;
        }
        // a client that goes away destroys the body (and the S3 request)
        pipeline(object.body, res, (error) => {
          if (error && error.code !== "ERR_STREAM_PREMATURE_CLOSE") {
            logger.error("streaming an avatar failed", { error });
          }
        });
      },
      (error) => {
        logger.error("reading an avatar failed", { error });
        res.statusCode = 500;
        res.end();
      },
    );
  }

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, () => {
      server.off("error", reject);
      resolve();
    });
  });

  let closing;
  /**
   * Stop accepting connections, close every socket with 1001 (going away,
   * so clients reconnect) and resolve once the HTTP server has closed.
   * Sockets that don't finish the close handshake in time are terminated.
   */
  function close() {
    if (closing) return closing;
    shuttingDown = true;
    jobs.close();
    // no more changes; each session with anyone connected gets one last
    // write, everyone disconnected (#155)
    hub.close();
    accountEvents?.close();
    closing = (async () => {
      // that last write lands before the clients are told to reconnect
      // (1001), so the task they reconnect to loads it, and nothing from
      // here overwrites what they do there. Bounded: a store that doesn't
      // answer mustn't keep the sockets open
      await settled(hub.flush(), shutdownTimeout);
      // every socket's "close" handler (hub.disconnect) has run once these
      // resolve: they are added after it
      const socketsClosed = [...wss.clients].map(
        (ws) => new Promise((resolve) => ws.once("close", resolve)),
      );
      const httpClosed = new Promise((resolve) => server.close(resolve));
      for (const ws of wss.clients) ws.close(1001, "Server shutting down");
      const force = setTimeout(() => {
        for (const ws of wss.clients) ws.terminate();
        server.closeAllConnections?.();
      }, shutdownTimeout);
      force.unref();
      wss.close();
      await Promise.all([httpClosed, ...socketsClosed]);
      // then whatever else is still using the database: writes, sessions
      // being closed, a sweep, account checks
      try {
        await Promise.all([
          hub.flush(),
          jobs.idle(),
          accounts.idle?.(),
          ...pending,
        ]);
        mailer?.close();
        await pool?.end();
      } catch (error) {
        logger.error("closing the store failed", { error });
      }
    })();
    return closing;
  }

  return {
    port: server.address().port,
    close,
    sweepSessions,
    /**
     * Resolves once every pending session write has landed, and every
     * password-reset email has been looked up and sent (tests).
     */
    idle: () => Promise.all([hub.flush(), accounts.idle?.()]),
    /**
     * Run background job `name` now ("heartbeat", "auth sessions", ...),
     * or join its run in progress (tests).
     */
    runJob: (name) => jobs.run(name),
  };
}

module.exports = { createServer, createTokenBucket, CLOSE_CODES };
