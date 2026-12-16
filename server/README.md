## Live session server

This is the home of the NodeJS live session backend.
It allows a Storyteller and their players to communicate through
a WebSocket interface with each other.

The server is its own package: its dependencies are in `server/package.json`,
not the app's. It needs Node.js 22.12 or newer.

### Local setup

From the project root:

```shell
npm install
npm run dev:server     # ws://localhost:8001, no TLS
npm run serve:local    # the app, pointed at the local server
```

### Live setup

```shell
cd server/
npm ci --omit=dev
TLS_CERT=/path/to/fullchain.pem TLS_KEY=/path/to/privkey.pem node index.js
```

Without `TLS_CERT`/`TLS_KEY` (and outside development) the server reads the
Let's Encrypt certificate for clocktower.live from
`/etc/letsencrypt/live/clocktower.live/`. To have it restart on crash or
reboot, use [pm2](https://pm2.keymetrics.io/) with the provided
`ecosystem.config.js`.

The server shuts down gracefully on `SIGTERM`/`SIGINT`: it stops accepting
connections and closes every socket with code 1001, so clients reconnect
once a new instance is up.

### Configuration

| Variable        | Default                                  | Meaning                                                       |
| --------------- | ---------------------------------------- | ------------------------------------------------------------- |
| `PORT`          | `8001`                                   | Port for WebSocket and HTTP                                   |
| `TLS_CERT`      | Let's Encrypt path (none in development) | Certificate file; set together with `TLS_KEY`                 |
| `TLS_KEY`       | Let's Encrypt path (none in development) | Private key file                                              |
| `NODE_ENV`      |                                          | `development` serves plain `ws://` when no certificate is set |
| `PING_INTERVAL` | `30000`                                  | Heartbeat interval in ms; sockets that miss one are dropped   |
| `METRICS_TOKEN` | unset (metrics off)                      | Bearer token for `/metrics`                                   |
| `ALLOWED_ORIGINS` | `localhost,*.github.io,clocktower.live` | Comma-separated hostnames whose pages may connect (see below) |
| `MAX_PAYLOAD`   | `1048576` (1 MiB)                        | Largest message in bytes; bigger ones close the socket (1009) |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` or `silent` |
| `RATE_LIMIT_BURST` | `100` | Messages a socket may send at once |
| `RATE_LIMIT_PER_SECOND` | `10` | Sustained messages per second per socket |

### Allowed origins

Browsers send the page's origin with the WebSocket handshake, and the server
only accepts pages whose hostname matches `ALLOWED_ORIGINS`. A `*` matches
exactly one DNS label, so `*.github.io` accepts `someone.github.io` but not
`a.b.github.io`. Any port is accepted. Patterns accept both `http` and
`https` unless they name a scheme, as in `https://example.com`.

### Connections and messages

Clients connect to `/<channel>/<playerId>`. The channel is 1 to 10 letters or
digits (case-insensitive) and the player id is 1 to 64 characters from
`A-Z a-z 0-9 _ -`; anything else is refused with HTTP 400. Messages must be
JSON arrays of the form `[command, params]`; anything else is dropped.

### Rate limit and close codes

Each socket has a token bucket: it may send `RATE_LIMIT_BURST` messages at
once, refilled at `RATE_LIMIT_PER_SECOND`. The server closes sockets with
these codes:

| Code | Meaning                         | Client                       |
| ---- | ------------------------------- | ---------------------------- |
| 1001 | Server shutting down            | Reconnects                   |
| 1009 | Message over `MAX_PAYLOAD`      | Reconnects                   |
| 4001 | The channel already has a host  | Leaves, shows the reason     |
| 4002 | Player secret failed validation | Leaves, shows the reason     |
| 4003 | Rate limited                    | Reconnects after 3 seconds   |

### Logs

The server writes one JSON object per line to stdout. `info` logs connection
lifecycle events (connected, disconnected, rejected, rate limited, timeouts);
`debug` adds the command name and size of every message. Message payloads
(which contain secret role assignments) and client IP addresses are never
logged.

### HTTP endpoints

- `GET /healthz`: `200 {"status":"ok"}`, or `503` while shutting down.
- `GET /metrics`: Prometheus metrics, only when `METRICS_TOKEN` is set, and
  only with `Authorization: Bearer <METRICS_TOKEN>` (401 otherwise).
- Everything else: 404.

### Using it from code

`createServer(options)` in `server.js` starts a server and resolves to
`{ port, close() }`. The tests in `tests/server/` use it with `port: 0`.
