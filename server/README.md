## Live session server

This is the home of the NodeJS live session backend. It speaks two protocols
on the same port:

- **`/v2/<session>`: the server hosts the game engine** (`engine/`, ADR 0001,
  #60 step 2). Clients send engine commands and receive only their own view.
  See [The engine protocol](#the-engine-protocol-v2session).
- **`/<channel>/<playerId>`: the old relay**, which forwards messages between
  the storyteller's browser and the players. The current app still uses it;
  it is removed once the app has switched to `/v2` (#60 step 3).

The server is its own package: its dependencies are in `server/package.json`,
not the app's. It needs **Node.js 22.18 or newer**: the server is CommonJS and
`require()`s the TypeScript engine directly, which relies on Node's type
stripping (unflagged in 22.18) and `require()` of ES modules (unflagged in
22.12). There is no build step. `engine/package.json` marks the engine as an
ES module package so Node doesn't have to guess.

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
| `SESSION_TTL` | `86400000` (24 h) | ms a `/v2` session is kept once nobody is connected |

### Allowed origins

Browsers send the page's origin with the WebSocket handshake, and the server
only accepts pages whose hostname matches `ALLOWED_ORIGINS`. A `*` matches
exactly one DNS label, so `*.github.io` accepts `someone.github.io` but not
`a.b.github.io`. Any port is accepted. Patterns accept both `http` and
`https` unless they name a scheme, as in `https://example.com`.

### The engine protocol (`/v2/<session>`)

The session name follows the same rules as a relay channel (1 to 10 letters
or digits, case-insensitive). Because of this route, a relay channel can't be
called `v2`. Every message is one JSON object with a `t` field; the types are
in [`engine/protocol.ts`](../engine/protocol.ts), shared with the app.

Client to server:

| Message | Meaning |
| --- | --- |
| `{ t: "join", member: { id, secret, name }, as }` | First message on a socket. `as` is `"storyteller"`, `"player"` or `"spectator"`. |
| `{ t: "command", id, command }` | Apply an engine `Command` as the joined member. `id` is a client-chosen string (up to 64 characters) or number. |
| `{ t: "ping" }` | Answered with `{ t: "pong" }`. |

Server to client:

| Message | Meaning |
| --- | --- |
| `{ t: "welcome", protocol, session, me }` | The join worked; `me` is the engine `Member`. A `view` follows. |
| `{ t: "view", view }` | The receiver's own `GameView`: after joining, and after every change to the session by anyone. |
| `{ t: "result", id, ok, error? }` | The outcome of the receiver's command, sent after the views it caused. |
| `{ t: "effect", effect }` | A `notify` effect (a character was sent, a promotion was offered), only to the member it names; or an `analytics` effect, only to the socket whose command caused it. |
| `{ t: "error", code, message }` | A protocol error (below). |

Error codes: `bad_message` (not JSON or not a known shape), `not_joined`
(a command before joining), `already_joined`, and three that end the
connection: `auth_failed` (close 4002), `no_session` (4004) and
`not_storyteller` (4005).

**What the server does with a command.** It runs `apply(state, actor,
command)` with the actor set to the socket's authenticated member; a client
can't name a different actor (#1). On success it sends each connected socket
`view(state, itsMember)`, never anyone else's view, then performs the effects:

- `notify` goes only to its target member's sockets;
- `voteClock` drives a single-shot timer per session that applies `tickVote`
  as `system`, so the vote clock runs on the server;
- `analytics` goes only to the socket that sent the command, so the browser
  that acted reports it once (it adds day and night lengths to
  `phase_change` from its own clock, see `src/game/analytics.ts`).

A rejected command gets `result` with the engine's error and changes nothing.

#### Identity (until accounts, #67)

Members use today's credential: a random secret, and the public id
`"__s_" + base64url(SHA-256(pepper + secret))`, computed as in
`src/store/socket.js` and checked by `server/identity.js`. Unlike the relay,
the secret travels in the `join` message, not the URL, so it doesn't end up in
access logs.

- **The first `join` as storyteller creates the session** with a new game and
  makes that member its storyteller.
- **Later storyteller joins are refused** (`not_storyteller`) unless the
  member is already a storyteller in the game, e.g. after accepting a
  promotion (#3).
- **Players and spectators join freely** once the session exists; before
  that they get `no_session`. They are added with `addMember` as `system`.
- **Reconnecting with the same id resumes the same member**, with their own
  kind (a promoted player comes back as a storyteller) and name; the `name`
  in a later `join` is ignored, use `setMyName`.

#### Presence and expiry

A member is connected while at least one of their sockets is open (several
tabs or devices are fine). When the last one closes the server applies
`setConnected false`; the member, their seat and everything else stay. When
nobody at all is connected, the session expires after `SESSION_TTL` and is
deleted; a storyteller can then start a new game under the same name.

#### Storage

Active sessions live in memory and are written through to a `SessionStore`
(`server/sessions.js`) after every change: `{ state, expiresAt }`, where
`expiresAt` is set only while nobody is connected. The default store is in
memory and lost on restart. A durable store (DynamoDB / Redis) only needs
`get`, `set` and `delete`, and is passed as `createServer({ store })`. A
session loaded from the store marks every member disconnected and restarts a
running vote clock.

### Relay connections and messages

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
| 4004 | `/v2`: no such session          | Retries later                |
| 4005 | `/v2`: not a storyteller here   | Leaves, shows the reason     |

The rate limit, `MAX_PAYLOAD`, origin check and heartbeat apply to both
protocols.

### Logs

The server writes one JSON object per line to stdout. `info` logs connection
lifecycle events (connected, disconnected, rejected, rate limited, timeouts)
and, for `/v2`, sessions created, loaded and expired, and members joining
(by kind, not id); `debug` adds the command name and size of every message,
and whether a `/v2` command was applied. Message payloads
(which contain secret role assignments) and client IP addresses are never
logged.

### HTTP endpoints

- `GET /healthz`: `200 {"status":"ok"}`, or `503` while shutting down.
- `GET /metrics`: Prometheus metrics, only when `METRICS_TOKEN` is set, and
  only with `Authorization: Bearer <METRICS_TOKEN>` (401 otherwise). Besides
  the relay's metrics there are `sessions_concurrent`, `commands_applied` and
  `commands_rejected` for `/v2`.
- Everything else: 404.

### Using it from code

`createServer(options)` in `server.js` starts a server and resolves to
`{ port, close() }`. The tests in `tests/server/` use it with `port: 0`; the
`/v2` tests are in `tests/server/v2/`.
