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

### HTTP endpoints

- `GET /healthz`: `200 {"status":"ok"}`, or `503` while shutting down.
- `GET /metrics`: Prometheus metrics, only when `METRICS_TOKEN` is set, and
  only with `Authorization: Bearer <METRICS_TOKEN>` (401 otherwise).
- Everything else: 404.

### Using it from code

`createServer(options)` in `server.js` starts a server and resolves to
`{ port, close() }`. The tests in `tests/server/` use it with `port: 0`.
