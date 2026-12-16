const crypto = require("crypto");
const http = require("http");
const https = require("https");
const { URL } = require("url");
const WebSocket = require("ws");
const client = require("prom-client");

const DEFAULTS = {
  port: 8001,
  pingInterval: 30 * 1000,
  shutdownTimeout: 10 * 1000,
};

const consoleLogger = {
  info: (...args) => console.log(...args),
  error: (...args) => console.error(...args),
};

function noop() {}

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
 * @param {number} [options.pingInterval=30000] heartbeat interval in ms
 * @param {{token: string}} [options.metrics] serve Prometheus metrics at
 *   /metrics to requests with "Authorization: Bearer <token>"; off if unset
 * @param {object} [options.logger] { info, error }
 * @returns {Promise<{port: number, close: () => Promise<void>}>}
 */
async function createServer(options = {}) {
  const { port, tls, pingInterval, shutdownTimeout } = {
    ...DEFAULTS,
    ...Object.fromEntries(
      Object.entries(options).filter(([, v]) => v !== undefined),
    ),
  };
  const logger = options.logger || consoleLogger;

  const register = new client.Registry();
  register.setDefaultLabels({ app: "clocktower-online" });

  let shuttingDown = false;
  const server = tls ? https.createServer(tls) : http.createServer();
  const wss = new WebSocket.Server({
    server,
    verifyClient: (info) =>
      !!info.origin &&
      !!info.origin.match(
        /^https?:\/\/([^.]+\.github\.io|localhost|clocktower\.live)/i,
      ),
  });

  // calculate latency on heartbeat
  function heartbeat() {
    this.latency = Math.round((new Date().getTime() - this.pingStart) / 2);
    this.counter = 0;
    this.isAlive = true;
  }

  // map of channels currently in use
  const channels = {};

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
        this.set(Object.keys(channels).length);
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
    // url pattern: clocktower.live/<channel>/<playerId|host>
    const url = new URL(req.url, "wss://clocktower.live/");
    [ws.channel, ws.playerId] = url.pathname
      .replace(/^\//, "")
      .split("/")
      .map((c) => decodeURIComponent(c));
    ws.channel = ws.channel.toLowerCase();
    // check for another host on this channel
    if (
      ws.playerId === "host" &&
      channels[ws.channel] &&
      channels[ws.channel].some(
        (client) =>
          client !== ws &&
          client.readyState === WebSocket.OPEN &&
          client.playerId === "host",
      )
    ) {
      logger.info(ws.channel, "duplicate host");
      ws.close(1000, `The channel "${ws.channel}" already has a host`);
      metrics.connection_terminated_host.inc();
      return;
    }
    // Validate the player ID to confirm it's not an impersonation.
    if (ws.playerId && ws.playerId.indexOf("__s_") === 0) {
      let correctPlayerId;
      let rawSecret = url.searchParams.get("secret");
      if (rawSecret) {
        let playerSecret = new Uint8Array(Buffer.from(rawSecret, "base64url"));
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
        logger.info(
          ws.channel,
          ws.playerId,
          ws._socket.remoteAddress,
          "possible player impersonation rejected",
        );
        ws.close(1000, "Player secret failed to validate.");
        metrics.connection_terminated_player_validate.inc();
        return;
      }
    }
    ws.isAlive = true;
    ws.pingStart = new Date().getTime();
    ws.counter = 0;
    // add channel to list
    if (!channels[ws.channel]) {
      channels[ws.channel] = [];
    }
    channels[ws.channel].push(ws);
    // start ping pong
    ws.ping(noop);
    ws.on("pong", heartbeat);
    // handle message
    ws.on("message", function incoming(buffer) {
      const data = buffer.toString();
      metrics.messages_incoming.inc();
      // check rate limit (max 5msg/second)
      ws.counter++;
      if (ws.counter > (5 * pingInterval) / 1000) {
        logger.info(ws.channel, "disconnecting user due to spam");
        ws.close(
          1000,
          "Your app seems to be malfunctioning, please clear your browser cache.",
        );
        metrics.connection_terminated_spam.inc();
        return;
      }
      const messageType = data
        .toLocaleLowerCase()
        .substr(1)
        .split(",", 1)
        .pop();
      switch (messageType) {
        case '"ping"':
          // ping messages will only be sent host -> all or all -> host
          channels[ws.channel].forEach(function each(client) {
            if (
              client !== ws &&
              client.readyState === WebSocket.OPEN &&
              (ws.playerId === "host" || client.playerId === "host")
            ) {
              client.send(
                data.replace(
                  /latency/,
                  (client.latency || 0) + (ws.latency || 0),
                ),
              );
              metrics.messages_outgoing.inc();
            }
          });
          break;
        case '"direct"':
          // handle "direct" messages differently
          logger.info(
            new Date(),
            wss.clients.size,
            ws.channel,
            ws.playerId,
            ws._socket.remoteAddress,
            data,
          );
          try {
            const dataToPlayer = JSON.parse(data)[1];
            channels[ws.channel].forEach(function each(client) {
              if (
                client !== ws &&
                client.readyState === WebSocket.OPEN &&
                dataToPlayer[client.playerId]
              ) {
                client.send(JSON.stringify(dataToPlayer[client.playerId]));
                metrics.messages_outgoing.inc();
              }
            });
          } catch (e) {
            logger.info("error parsing direct message JSON", e);
          }
          break;
        default:
          // all other messages
          logger.info(
            new Date(),
            wss.clients.size,
            ws.channel,
            ws.playerId,
            data,
          );
          channels[ws.channel].forEach(function each(client) {
            if (client !== ws && client.readyState === WebSocket.OPEN) {
              client.send(data);
              metrics.messages_outgoing.inc();
            }
          });
          break;
      }
    });
  });

  // start ping interval timer
  const interval = setInterval(function ping() {
    // ping each client
    wss.clients.forEach(function each(ws) {
      if (ws.isAlive === false) {
        metrics.connection_terminated_timeout.inc();
        return ws.terminate();
      }
      ws.isAlive = false;
      ws.pingStart = new Date().getTime();
      ws.ping(noop);
    });
    // clean up empty channels
    for (let channel in channels) {
      if (
        !channels[channel].length ||
        !channels[channel].some(
          (ws) =>
            ws &&
            (ws.readyState === WebSocket.OPEN ||
              ws.readyState === WebSocket.CONNECTING),
        )
      ) {
        delete channels[channel];
      }
    }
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
          logger.error("collecting metrics failed", error);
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

module.exports = { createServer };
