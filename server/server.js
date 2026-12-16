const crypto = require("crypto");
const http = require("http");
const https = require("https");
const { URL } = require("url");
const WebSocket = require("ws");
const client = require("prom-client");
const {
  createOriginCheck,
  parseConnectionUrl,
  parseMessage,
} = require("./validation");
const { createLogger } = require("./logger");

const DEFAULTS = {
  port: 8001,
  pingInterval: 30 * 1000,
  maxPayload: 1024 * 1024,
  rateLimit: { burst: 100, perSecond: 10 },
  shutdownTimeout: 10 * 1000,
};

/**
 * Application close codes. The client stops on DUPLICATE_HOST and
 * AUTH_FAILED and shows the reason; it reconnects on anything else except
 * 1000 (a normal close).
 */
const CLOSE_CODES = {
  DUPLICATE_HOST: 4001,
  AUTH_FAILED: 4002,
  RATE_LIMITED: 4003,
};

function noop() {}

/**
 * A token bucket: holds up to `burst` tokens and refills `perSecond` tokens
 * per second. take() spends one token, or returns false if there is none.
 */
function createTokenBucket({ burst, perSecond }, now = Date.now) {
  let tokens = burst;
  let last = now();
  return {
    take() {
      const t = now();
      tokens = Math.min(burst, tokens + ((t - last) / 1000) * perSecond);
      last = t;
      if (tokens < 1) return false;
      tokens -= 1;
      return true;
    },
  };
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
 *   "clocktower.live" or "*.github.io"; see validation.js for the default
 * @param {number} [options.maxPayload=1048576] largest accepted message in
 *   bytes; bigger ones close the socket with 1009
 * @param {number} [options.pingInterval=30000] heartbeat interval in ms
 * @param {{burst: number, perSecond: number}} [options.rateLimit] per-socket
 *   token bucket; a socket that runs dry is closed with 4003
 * @param {{token: string}} [options.metrics] serve Prometheus metrics at
 *   /metrics to requests with "Authorization: Bearer <token>"; off if unset
 * @param {object} [options.logger] { debug, info, warn, error }, each
 *   (msg, fields); defaults to JSON lines on stdout at level "info"
 * @returns {Promise<{port: number, close: () => Promise<void>}>}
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
  } = {
    ...DEFAULTS,
    ...Object.fromEntries(
      Object.entries(options).filter(([, v]) => v !== undefined),
    ),
  };
  const logger = options.logger || createLogger();

  const register = new client.Registry();
  register.setDefaultLabels({ app: "clocktower-online" });

  let shuttingDown = false;
  const server = tls ? https.createServer(tls) : http.createServer();
  const isAllowedOrigin = createOriginCheck(allowedOrigins);
  const wss = new WebSocket.Server({
    server,
    maxPayload,
    verifyClient: (info, done) => {
      if (!isAllowedOrigin(info.origin)) return done(false, 401);
      // url pattern: /<channel>/<playerId|host>?secret=<secret>
      const target = parseConnectionUrl(info.req.url);
      if (!target) return done(false, 400);
      info.req.target = target;
      done(true);
    },
  });

  // calculate latency on heartbeat
  function heartbeat() {
    this.latency = Math.round((new Date().getTime() - this.pingStart) / 2);
    this.isAlive = true;
  }

  // channel name -> Set of sockets that passed validation. A socket is
  // removed when it closes, and a channel as soon as it is empty.
  const channels = new Map();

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
    channels_concurrent: new client.Gauge({
      name: "channels_concurrent",
      help: "Concurrent Channels",
      registers: [register],
      collect() {
        this.set(channels.size);
      },
    }),
    channel_sockets: new client.Gauge({
      name: "channel_sockets",
      help: "Sockets joined to a channel",
      registers: [register],
      collect() {
        let count = 0;
        for (const sockets of channels.values()) count += sockets.size;
        this.set(count);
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
    connection_terminated_host: new client.Counter({
      name: "connection_terminated_host",
      help: "Terminated connection due to host already present",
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
    connection_terminated_player_validate: new client.Counter({
      name: "connection_terminated_player_validate",
      help: "Terminated connection due to player validation failure",
      registers: [register],
    }),
  };

  // a new client connects
  wss.on("connection", function connection(ws, req) {
    const { channel, playerId, secret } = req.target;
    ws.channel = channel;
    ws.playerId = playerId;
    const role = playerId === "host" ? "host" : "player";
    // protocol errors (e.g. a message over maxPayload) close the socket;
    // without a listener they would crash the process
    ws.on("error", (error) => {
      logger.warn("socket error", { channel, role, error });
    });
    // check for another host on this channel
    if (
      ws.playerId === "host" &&
      [...(channels.get(channel) || [])].some(
        (client) =>
          client.readyState === WebSocket.OPEN && client.playerId === "host",
      )
    ) {
      logger.info("rejected duplicate host", { channel });
      ws.close(
        CLOSE_CODES.DUPLICATE_HOST,
        `The channel "${ws.channel}" already has a host`,
      );
      metrics.connection_terminated_host.inc();
      return;
    }
    // Validate the player ID to confirm it's not an impersonation.
    if (ws.playerId.startsWith("__s_")) {
      let correctPlayerId;
      if (secret) {
        let playerSecret = new Uint8Array(Buffer.from(secret, "base64url"));
        const digestInput = new Uint8Array([
          155,
          113,
          7,
          193,
          229,
          225,
          124,
          147,
          153,
          27,
          254,
          60,
          164,
          234,
          108,
          10,
          ...playerSecret,
        ]);
        correctPlayerId =
          "__s_" +
          crypto.createHash("sha256").update(digestInput).digest("base64url");
      }
      if (ws.playerId !== correctPlayerId) {
        logger.info("rejected player secret", { channel });
        ws.close(CLOSE_CODES.AUTH_FAILED, "Player secret failed to validate.");
        metrics.connection_terminated_player_validate.inc();
        return;
      }
    }
    ws.isAlive = true;
    ws.pingStart = new Date().getTime();
    const bucket = createTokenBucket({ ...DEFAULTS.rateLimit, ...rateLimit });
    // join the channel
    if (!channels.has(channel)) channels.set(channel, new Set());
    channels.get(channel).add(ws);
    logger.info("connected", { channel, role, clients: wss.clients.size });
    ws.on("close", (code) => {
      const sockets = channels.get(channel);
      sockets.delete(ws);
      if (!sockets.size) channels.delete(channel);
      logger.info("disconnected", { channel, role, code });
    });
    // start ping pong
    ws.ping(noop);
    ws.on("pong", heartbeat);
    // handle message
    ws.on("message", function incoming(data, isBinary) {
      // ignore anything that arrives after we started closing the socket
      if (ws.readyState !== WebSocket.OPEN) return;
      metrics.messages_incoming.inc();
      if (!bucket.take()) {
        logger.info("rate limited", { channel, role });
        ws.close(CLOSE_CODES.RATE_LIMITED, "Too many messages");
        metrics.connection_terminated_spam.inc();
        return;
      }
      const text = isBinary ? null : data.toString();
      const message = text && parseMessage(text);
      if (!message) {
        logger.debug("dropped invalid message", {
          channel,
          role,
          bytes: data.length,
        });
        return;
      }
      logger.debug("message", {
        channel,
        role,
        command: message[0].slice(0, 32),
        bytes: data.length,
      });
      relay(ws, message, text);
    });
  });

  /**
   * Send to every other open socket in ws's channel. `payload(client)`
   * returns the data for that client, or undefined to skip it.
   */
  function sendToChannel(ws, payload) {
    for (const client of channels.get(ws.channel)) {
      if (client === ws || client.readyState !== WebSocket.OPEN) continue;
      const data = payload(client);
      if (data === undefined) continue;
      client.send(data);
      metrics.messages_outgoing.inc();
    }
  }

  function relay(ws, [command, params], data) {
    const isHost = (client) => client.playerId === "host";
    switch (command) {
      case "ping":
        // ping messages will only be sent host -> all or all -> host.
        // A "latency" param is replaced by the round trip estimate.
        sendToChannel(ws, (client) =>
          isHost(ws) || isHost(client)
            ? JSON.stringify([
                command,
                Array.isArray(params)
                  ? params.map((p) =>
                      p === "latency"
                        ? (client.latency || 0) + (ws.latency || 0)
                        : p,
                    )
                  : params,
              ])
            : undefined,
        );
        break;
      case "direct":
        // params maps player ids to the message each of them receives
        if (!params || typeof params !== "object") return;
        sendToChannel(ws, (client) =>
          Object.hasOwn(params, client.playerId) && params[client.playerId]
            ? JSON.stringify(params[client.playerId])
            : undefined,
        );
        break;
      default:
        // everything else goes to everyone else, unchanged
        sendToChannel(ws, () => data);
    }
  }

  // start ping interval timer
  const interval = setInterval(function ping() {
    // ping each client
    wss.clients.forEach(function each(ws) {
      if (ws.isAlive === false) {
        metrics.connection_terminated_timeout.inc();
        logger.info("heartbeat timeout", { channel: ws.channel });
        return ws.terminate();
      }
      ws.isAlive = false;
      ws.pingStart = new Date().getTime();
      ws.ping(noop);
    });
  }, pingInterval);

  // HTTP endpoints: /healthz, and /metrics when a token is configured
  const metricsToken = options.metrics && options.metrics.token;
  server.on("request", (req, res) => {
    const { pathname } = new URL(req.url, "http://localhost/");
    if (pathname === "/healthz") {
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
    } else {
      res.statusCode = 404;
      res.end();
    }
  });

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
    clearInterval(interval);
    closing = new Promise((resolve) => {
      server.close(() => resolve());
      for (const ws of wss.clients) ws.close(1001, "Server shutting down");
      const force = setTimeout(() => {
        for (const ws of wss.clients) ws.terminate();
        server.closeAllConnections?.();
      }, shutdownTimeout);
      force.unref();
      wss.close();
    });
    return closing;
  }

  return { port: server.address().port, close };
}

module.exports = { createServer, createTokenBucket, CLOSE_CODES };
