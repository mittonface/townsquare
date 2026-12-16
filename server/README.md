## Live session server

This is the home of the NodeJS live session backend. **The server hosts the
game engine** (`engine/`, ADR 0001, #60): clients connect to `/v2/<session>`,
send engine commands and receive only their own view. See
[The engine protocol](#the-engine-protocol-v2session).

The old relay (`/<channel>/<playerId>`, which forwarded messages between the
storyteller's browser and the players) was removed in #60 step 3. Its URLs
are refused with HTTP 400.

**Why the URL keeps `/v2/`.** The protocol version stays in the path, rather
than moving to `/<session>`, so that:

- a browser still running an old cached app, which connects to
  `/<channel>/<playerId>`, is refused at the handshake instead of reaching a
  session and failing on its first message;
- a later incompatible protocol can live beside this one at `/v3/` while
  clients update;
- the app and its tests need no change (`sessionUrl()` in
  `src/game/remoteClient.ts`).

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

Sessions are kept in memory unless `DATABASE_URL` is set; see
[Database](#database) to run with Postgres.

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
| `SESSION_TTL` | `86400000` (24 h) | ms a session is kept once nobody is connected |
| `DATABASE_URL` | unset (sessions in memory) | Postgres connection string, e.g. `postgres://user:pass@host:5432/db`. Migrates on start and keeps sessions there; see [Database](#database) |

### Allowed origins

Browsers send the page's origin with the WebSocket handshake, and the server
only accepts pages whose hostname matches `ALLOWED_ORIGINS`. A `*` matches
exactly one DNS label, so `*.github.io` accepts `someone.github.io` but not
`a.b.github.io`. Any port is accepted. Patterns accept both `http` and
`https` unless they name a scheme, as in `https://example.com`.

### The engine protocol (`/v2/<session>`)

The session name is 1 to 10 letters or digits, case-insensitive; any other
path is refused with HTTP 400. Every message is one JSON object with a `t`
field; the types are in [`engine/protocol.ts`](../engine/protocol.ts), shared
with the app. Anything else (not JSON, a binary frame, an unknown type) is
answered with `bad_message`, or dropped if binary; the socket stays open.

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
`"__s_" + base64url(SHA-256(pepper + secret))`, computed in
`src/game/identity.ts` and checked by `server/identity.js`. The secret travels
in the `join` message, not the URL, so it doesn't end up in access logs.

- **The first `join` as storyteller creates the session** with a new game and
  makes that member its storyteller.
- **Later storyteller joins are refused** (`not_storyteller`) unless the
  member is already a storyteller in the game, e.g. after accepting a
  promotion (#3).
- **Players and spectators join freely** once the session exists; before
  that they get `no_session`. They are added with `addMember` as `system`.
- **Reconnecting with the same id resumes the same member**, with their own
  kind (a promoted player comes back as a storyteller) and name; the `name`
  in a later `join` is ignored; the host applies account name changes with
  `setMemberName`.

#### Presence and expiry

A member is connected while at least one of their sockets is open (several
tabs or devices are fine). When the last one closes the server applies
`setConnected false`; the member, their seat and everything else stay. When
nobody at all is connected, the session expires after `SESSION_TTL` and is
deleted; a storyteller can then start a new game under the same name.

#### Storage

Active sessions live in memory and are written through to a `SessionStore`
(`server/sessions.js`) after every change: `{ state, expiresAt, version }`,
where `expiresAt` is set only while nobody is connected and `version` grows
by one with every write. A store rejects a write whose version isn't newer
than the stored one (`VersionConflictError`), so a late write never
overwrites a newer state; the server logs it as `stale session write
rejected`. A session loaded from the store marks every member disconnected
and restarts a running vote clock.

There are two stores, chosen at start (the log line `session store` says
which):

- **Postgres** when `DATABASE_URL` is set (`server/db/sessions.js`): sessions
  survive restarts and deploys. See [Database](#database).
- **In memory** otherwise: lost on restart. Tests and local development
  without a database use it.

A store implements `get`, `set`, `delete`, `list` and `deleteExpired`;
another one can be passed as `createServer({ store })`. Every hour the server
deletes sessions that expired while no server held them.
`tests/server/sessionStore.test.js` runs the same contract tests against both
stores.

### Database

The server uses one Postgres database (ADR 0002) for live sessions and,
later, accounts and game history. Locally, run it with Docker from the
project root:

```shell
docker compose up -d db    # Postgres 17 on localhost:55432
DATABASE_URL=postgres://townsquare:townsquare@localhost:55432/townsquare npm run dev:server
docker compose down        # stop it; the data stays in a named volume
```

The host port is 55432, not 5432, so it doesn't clash with a Postgres you
already run.

**Migrations** are plain SQL files in `server/migrations/`, named
`NNNN_name.sql` and applied in order. The server applies pending ones on
start when `DATABASE_URL` is set; `npm run migrate` (in the root or
`server/`) does the same without starting the server. The runner
(`server/db/migrate.js`) takes a Postgres advisory lock, applies each
migration in its own transaction and records it in `schema_migrations` with
a SHA-256 checksum. It refuses to run if an applied migration was edited or
its file deleted: migrations are forward-only, so fix mistakes with a new
one.

`0001_initial_schema.sql` creates the whole ADR 0002 data model, so later
phases only add code:

| Table | Holds |
| --- | --- |
| `accounts` | Login email (`email_normalized` is unique and lowercase), argon2id hash, display name, wrapped notebook key |
| `auth_sessions` | Cookie token hashes; deleted with the account |
| `login_throttle` | Failed logins per email or IP |
| `live_sessions` | The session store: engine state as JSONB, `version`, `expires_at` |
| `games`, `game_participants`, `game_votes`, `game_ballots` | Finished games. Deleting an account sets `game_participants.account_id` to null and keeps the rows |

### Rate limit and close codes

Each socket has a token bucket: it may send `RATE_LIMIT_BURST` messages at
once, refilled at `RATE_LIMIT_PER_SECOND`. The server closes sockets with
these codes:

| Code | Meaning                         | Client                       |
| ---- | ------------------------------- | ---------------------------- |
| 1001 | Server shutting down            | Reconnects                   |
| 1009 | Message over `MAX_PAYLOAD`      | Reconnects                   |
| 4002 | Member secret failed validation | Leaves, shows the reason     |
| 4003 | Rate limited                    | Reconnects after 3 seconds   |
| 4004 | No such session (nobody hosts it yet) | Retries, shows "waiting" |
| 4005 | Not a storyteller in this session | Leaves, shows the reason   |

4001 (the relay's "channel already has a host") is no longer used.

### Logs

The server writes one JSON object per line to stdout. `info` logs connection
lifecycle events (connected, disconnected, rejected, rate limited, timeouts),
sessions created, loaded and expired, and members joining and leaving (by
kind, not id); `debug` adds each command's name and whether it was applied,
and the size of dropped messages. Message payloads (which contain secret
role assignments) and client IP addresses are never logged.

### HTTP endpoints

- `GET /healthz`: `200 {"status":"ok"}`, or `503` while shutting down.
- `GET /metrics`: Prometheus metrics, only when `METRICS_TOKEN` is set, and
  only with `Authorization: Bearer <METRICS_TOKEN>` (401 otherwise):
  `players_concurrent` (open sockets), `sessions_concurrent`,
  `messages_incoming`, `messages_outgoing`, `commands_applied`,
  `commands_rejected`, `connection_terminated_spam` and
  `connection_terminated_timeout`. The relay's `channels_concurrent`,
  `channel_sockets`, `connection_terminated_host` and
  `connection_terminated_player_validate` are gone.
- Everything else: 404.

### Using it from code

`createServer(options)` in `server.js` starts a server and resolves to
`{ port, close() }`. `close()` resolves once every socket has closed, the
pending store writes have finished and the database pool (if any) is closed.
The tests in `tests/server/` use it with `port: 0`: the transport protections
(origins, URLs, payload size, rate limit, logs, HTTP) and the store and
migration tests at the top level, the protocol in `tests/server/v2/`. The
Postgres tests need `TEST_DATABASE_URL` (see `tests/README.md`).
