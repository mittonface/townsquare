## Live session server

This is the home of the NodeJS live session backend. **The server hosts the
game engine** (`engine/`, ADR 0001, #60): clients connect to `/v2/<session>`,
send engine commands and receive only their own view. See
[The engine protocol](#the-engine-protocol-v2session).

**Live games need accounts** (ADR 0002, #67), and accounts need Postgres:
without `DATABASE_URL` the server still starts and serves `/healthz`, but
every `/v2` upgrade is refused with 503 and every `/api` request answers
`503 accounts_unavailable`, and the app says live games are unavailable.
The offline grimoire never talks to the server.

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
docker compose up -d db   # Postgres 17 on localhost:55432
DATABASE_URL=postgres://townsquare:townsquare@localhost:55432/townsquare npm run dev:server
npm run dev               # the app on http://localhost:8080
```

`npm run dev:server` serves plain `ws://` and `http://` on port 8001
(`NODE_ENV=development`). The app's dev server (and `vite preview`)
proxies `/api` and `/v2` to it (`GAME_SERVER_URL`, default
`http://localhost:8001`), so the app, the accounts API and the WebSocket
share one origin, as in production, and the session cookie works without
CORS. Open the app at `http://localhost:8080`: the development cookie
(below) is only set for `localhost`, so live games from a phone on the LAN
need HTTPS. `VITE_WS_URL` (e.g. `wss://example.com/`) points the app's
WebSocket somewhere else; the API stays on the page's origin.

### Live setup

```shell
cd server/
npm ci --omit=dev
TLS=on TLS_CERT=/path/to/fullchain.pem TLS_KEY=/path/to/privkey.pem node index.js
```

Outside `NODE_ENV=development` the server needs a **TLS mode** (#320) and
refuses to start without one:

- `TLS=on` with `TLS_CERT` and `TLS_KEY` serves `https://` and `wss://`
  itself. Setting both files without `TLS` means the same.
- `TLS=off` serves plain `http://` and `ws://` **for a TLS-terminating proxy
  in front** (Caddy, nginx, Traefik, a PaaS router). Everything else stays as
  in production: the session cookie is still `Secure` (`__Host-`), since the
  browser talks HTTPS to the proxy; `NODE_ENV=production` still requires
  `ALLOWED_ORIGINS` and refuses `SANDBOX_ACCOUNTS=*`. Set `TRUST_PROXY` to
  the number of proxies in front (usually `1`), or every client shares one
  per-IP limit; the server warns at start when it is `0`. Plain HTTP with no
  TLS proxy in front is **not supported** outside local development: browsers
  would not keep the `Secure` cookie, so nobody could sign in.

There is no built-in certificate path. Production (ECS) is unchanged: the
Docker image's entrypoint (`server/Dockerfile`) makes a throwaway
self-signed certificate for the ALB -> task hop and sets `TLS=on`, unless
`TLS=off` or certificate files are given.

At start the server logs one `configuration` line: `NODE_ENV`, port, TLS
mode, whether cookies are `Secure`, `TRUST_PROXY`, the allowed origins, the
static app directory, and which optional features are on: accounts, voice,
avatars (`s3`, `dir` or `off`), sandbox accounts (`*` or how many) and
metrics (never a secret). It refuses to start on a bad setting, listing
every one (`problems` in the `failed to start` line), not only the first.

It warns (`"level":"warn"`) about likely mistakes: at start, `TLS=off`
with `TRUST_PROXY=0`, and `NODE_ENV=production` without `DATABASE_URL`
(no accounts, so no live games); and once each, on the first requests
that show them, an `X-Forwarded-For` header arriving with `TRUST_PROXY=0`
(a proxy in front that per-IP limits don't count), and the first request
with an `Origin` (a sign-in, a `/v2` socket) coming from a page
`ALLOWED_ORIGINS` doesn't allow (usually the site's own address missing
from it).

#### Checking the configuration (`--check-config`)

```shell
node index.js --check-config     # in server/; in Docker Compose:
docker compose exec server node index.js --check-config
```

checks the configuration and what it connects to, prints one line per
check (`OK`, `WARN`, `ERROR` with a `fix:` line, or `SKIP`) and exits,
without starting the server or changing anything: **0** when the server
would start and work, **1** when something must be fixed. Every problem is
reported at once:

- **settings**: the same `loadConfig()` the server starts with
  (`config.js`), so it refuses exactly what start refuses, and the start
  warnings above;
- **static app**: `STATIC_DIR`'s `index.html` and every file it loads
  from the site (`/assets/...`);
- **database**: `DATABASE_URL` reachable and signed in (a wrong password,
  an unknown database, nothing listening each get their own fix), and its
  migrations: pending ones are fine (the server applies them on start), an
  applied one that was edited or is missing is an error, as it is at start;
- **voice**: LiveKit's API (`LIVEKIT_URL`'s host over http(s)) reachable
  from here, and the key and secret accepted (it lists rooms). A
  certificate the server doesn't trust (Caddy's `local_certs`) is named:
  give the server the CA with `NODE_EXTRA_CA_CERTS`;
- **avatars**: `AVATAR_DIR` writable, or `AVATAR_BUCKET` reachable with
  the credentials accepted (it reads a key that doesn't exist under
  `avatars/`: `NoSuchKey`, or `AccessDenied` without `s3:ListBucket`, is a
  pass; a wrong key, secret, bucket or region is named).

Network checks give up after 5 seconds. The report never shows a secret.

Self-hosters should not run this by hand: see the
[self-hosting guide](../docs/self-hosting.md) and
[operations guide](../docs/operations.md) (the Docker Compose stack in
`deploy/compose/` runs the published image, which sets `TLS=off`,
`STATIC_DIR` and `AVATAR_DIR`, behind Caddy).

### Serving the app (`STATIC_DIR`)

Production serves the app from CloudFront and S3. Self-hosters can have
this server serve it too, so **one process serves the app, the API and the
WebSockets on one origin** (ADR 0002, #323): build the app (`npm run build`,
which runs `npm run fetch-assets` first and writes `dist/`) and set
`STATIC_DIR` to that directory:

```shell
npm run build
NODE_ENV=production TLS=off TRUST_PROXY=1 \
  ALLOWED_ORIGINS=https://play.example.com \
  DATABASE_URL=postgres://... STATIC_DIR=../dist node server/index.js
```

As CloudFront does in production, it:

- answers a path whose last segment has no `.` (a client-side route such as
  `/join/abc`) with `index.html`, and a missing file with 404;
- never answers the server's own paths with the app: `/api`, `/v2`,
  `/avatars`, `/livekit`, `/healthz` and `/metrics` (and everything under
  them) keep their own answers, 404s included;
- caches `assets/` (Vite's hashed bundles) for a year (`immutable`),
  `index.html` never without revalidating (`no-cache`), anything else for
  an hour, with `ETag`s; `.wasm` is `application/wasm`;
- sends production's security headers on every response (CSP with
  `'wasm-unsafe-eval'` and index.html's inline scripts by hash, HSTS,
  `X-Frame-Options: DENY`, `Referrer-Policy`, `Permissions-Policy` with the
  camera and microphone for this origin only with voice,
  `Cross-Origin-Opener-Policy`, `nosniff`). They come from
  `securityHeaders.js`, which a test keeps equal to
  `infra/site/cdn.tf`. HSTS and `upgrade-insecure-requests` are left out
  only for plain-HTTP development.

`index.html` is read once at start; restart after rebuilding. The server
does not compress responses: leave that to the proxy in front.

The server shuts down gracefully on `SIGTERM`/`SIGINT`: it stops accepting
connections and changes, writes each session anyone is connected to once
more (everyone disconnected), waits for that write, and only then closes
every socket with code 1001, so clients reconnect to the new instance and
find the last state there. It closes the database once the remaining
writes, sessions being closed, sweeps and account checks have finished.

### Configuration

| Variable        | Default                                  | Meaning                                                       |
| --------------- | ---------------------------------------- | ------------------------------------------------------------- |
| `PORT`          | `8001`                                   | Port for WebSocket and HTTP                                   |
| `TLS` | `on` when `TLS_CERT`/`TLS_KEY` are set; `off` with `NODE_ENV=development`; else **required** | `on`: serve `https`/`wss` with `TLS_CERT` and `TLS_KEY`. `off`: plain HTTP behind a TLS-terminating proxy, with `Secure` cookies and every production rule kept (set `TRUST_PROXY`). See [Live setup](#live-setup) |
| `TLS_CERT`      | unset | Certificate file (PEM, full chain), for `TLS=on`; set together with `TLS_KEY` |
| `TLS_KEY`       | unset | Private key file, for `TLS=on` |
| `NODE_ENV`      |                                          | `production` requires `ALLOWED_ORIGINS`; `development` allows plain HTTP without `TLS`, a non-`Secure` cookie on `localhost`, `SANDBOX_ACCOUNTS=*` and a temporary avatar directory |
| `STATIC_DIR` | unset (the app is served elsewhere, e.g. CloudFront) | The built app (`dist/`, with `index.html`) to serve on this origin, with an SPA fallback and production's cache and security headers; see [Serving the app](#serving-the-app-static_dir). The server refuses to start if it has no `index.html` |
| `PING_INTERVAL` | `30000`                                  | Heartbeat interval in ms; sockets that miss one are dropped   |
| `METRICS_TOKEN` | unset (metrics off)                      | Bearer token for `/metrics`                                   |
| `ALLOWED_ORIGINS` | `localhost`; **required** with `NODE_ENV=production` | Comma-separated hostnames whose pages may connect (see below). In production the server refuses to start without it |
| `MAX_PAYLOAD`   | `1048576` (1 MiB)                        | Largest message in bytes; bigger ones close the socket (1009) |
| `LOG_LEVEL` | `info` | `debug`, `info`, `warn`, `error` or `silent` |
| `RATE_LIMIT_BURST` | `100` | Messages a socket may send at once |
| `RATE_LIMIT_PER_SECOND` | `10` | Sustained messages per second per socket |
| `SESSION_TTL` | `600000` (10 min) | ms with nobody at all connected (players, storytellers, spectators) after which a live session closes for good; see [Closing empty sessions](#closing-empty-sessions) |
| `SESSION_SWEEP_MS` | `30000` (30 s) | ms between checks for sessions to close (the e2e tests shorten it) |
| `STARTUP_GRACE_MS` | `120000` (2 min) | ms after start in which no session closes, so clients can reconnect first |
| `STORYTELLER_GRACE_MS` | `300000` (5 min) | ms with no storyteller connected before anyone in the session may claim the role |
| `DATABASE_URL` | unset (no accounts, no live games) | Postgres connection string, e.g. `postgres://user:pass@host:5432/db`. Migrates on start and keeps accounts and sessions there; see [Database](#database). Needed for [accounts](#accounts-api), and so for live games |
| `LIVEKIT_URL` | unset (voice off) | The LiveKit server browsers connect to, `ws://` or `wss://`; the server calls its API on the same host over `http(s)`. Set all three `LIVEKIT_*` or none; see [Voice](#voice) |
| `LIVEKIT_API_KEY` | unset | LiveKit API key |
| `LIVEKIT_API_SECRET` | unset | LiveKit API secret (never sent to browsers or logged) |
| `AVATAR_BUCKET` | unset | S3 (or S3-compatible) bucket for uploaded avatars (objects under `avatars/`), which this server also serves at `/avatars/`. Credentials from the AWS default chain: the ECS task role in production; elsewhere `AWS_ACCESS_KEY_ID` and `AWS_SECRET_ACCESS_KEY` (the bucket needs get, put and delete). See [Avatars](#avatars) |
| `AVATAR_BUCKET_REGION` | `AWS_REGION`; `us-east-1` with `AVATAR_S3_ENDPOINT` | The bucket's region (R2: `auto`) |
| `AVATAR_S3_ENDPOINT` | unset (AWS S3) | An S3-compatible store's URL, e.g. `http://minio:9000` or `https://<account>.r2.cloudflarestorage.com`. Unset in production |
| `AVATAR_S3_FORCE_PATH_STYLE` | `true` with `AVATAR_S3_ENDPOINT` | `false` addresses the bucket as `<bucket>.<endpoint host>` instead of `<endpoint>/<bucket>`, for stores that only take that |
| `AVATAR_DIR` | a `townsquare-avatars` folder in the OS temp directory with `NODE_ENV=development`; else unset | Keep uploaded avatars in this directory instead, and serve them at `/avatars/` (development, tests). With neither this nor `AVATAR_BUCKET`, uploads answer `503 avatars_unavailable` and built-ins still work |
| `TRUST_PROXY` | `0` | Number of proxies in front of the server whose `X-Forwarded-For` entries are trusted, for the accounts API's per-IP limits. Behind a load balancer or a TLS proxy (`TLS=off`), set it (production: `2`, CloudFront and the ALB; one Caddy or nginx: `1`), or every client shares one limit. Too high, and clients can pick their own address |
| `SMTP_HOST` | unset (email off) | The SMTP server for [email](#email). Setting any `SMTP_*` switches email on (by SMTP) and needs `EMAIL_FROM` and `SITE_URL` too; the server refuses to start with a partial set |
| `SMTP_PORT` | `587`; `465` with `SMTP_TLS=tls`; `25` with `none` | Its port |
| `SMTP_TLS` | `starttls`; `tls` with `SMTP_PORT=465` | `starttls` (required: never falls back to plain text), `tls` (implicit TLS) or `none` (a relay on this host or a private network) |
| `SMTP_USER` | unset | SMTP login; set together with `SMTP_PASSWORD`, or neither |
| `SMTP_PASSWORD` | unset | SMTP password (never logged) |
| `EMAIL_TRANSPORT` | `smtp` when any `SMTP_*` is set; else unset (email off) | `ses` sends through Amazon SES's API with the default AWS credential chain (a task role, or `AWS_ACCESS_KEY_ID`/`AWS_SECRET_ACCESS_KEY`), needing `SES_REGION`; no `SMTP_*` then |
| `SES_REGION` | `AWS_REGION` | The SES region, for `EMAIL_TRANSPORT=ses` |
| `EMAIL_FROM` | unset | The sender: `noreply@example.com` or `Town Square <noreply@example.com>`; required with email on |
| `SITE_URL` | unset | The app's address, for the links in emails (`https://` outside development), e.g. `https://play.example.com`; required with email on |
| `SITE_NAME` | `Town Square` | The name in the emails' subject and text (at most 60 characters) |
| `SANDBOX_ACCOUNTS` | `*` (everyone) with `NODE_ENV=development`; else unset (nobody) | Account ids, separated by commas or spaces, that may host [sandbox games with bots](#sandbox-games-and-bots). `*` is refused in production |

### Allowed origins

Browsers send the page's origin with the WebSocket handshake, and the server
only accepts pages whose hostname matches `ALLOWED_ORIGINS` (by default
`localhost` only, for development). A `*` matches exactly one DNS label, so
`*.example.org` accepts `game.example.org` but not `a.b.example.org`. Any port is accepted. Patterns accept both `http` and
`https` unless they name a scheme, as in `https://example.com`.

### The engine protocol (`/v2/<session>`)

The session name is 1 to 10 letters or digits, case-insensitive; any other
path is refused with HTTP 400. Every message is one JSON object with a `t`
field; the types are in [`engine/protocol.ts`](../engine/protocol.ts), shared
with the app (protocol version 2). Anything else (not JSON, a binary frame,
an unknown type) is answered with `bad_message`, or dropped if binary; the
socket stays open.

The protocol is served by the hub: `createHub` in `v2.js` puts together
its parts in `hub/` (sessions and their storage, sockets, views, voice
enforcement, the vote and claims clocks, effects, the client's messages,
account changes) and owns the one way a session changes: `change`, or
`changeAndPublish` to also send the views and perform the effects.

**The upgrade is authenticated** (ADR 0002 section 4). The browser sends the
[session cookie](#accounts-api) with the WebSocket upgrade, and the server
checks it before the socket opens:

| Upgrade | Answer |
| --- | --- |
| `Origin` not allowed (checked first: cookies are ambient, so this is what stops another site's page from opening a socket as you) | HTTP 401 |
| Not `/v2/<session>` | HTTP 400 |
| No accounts (no `DATABASE_URL`) | HTTP 503 |
| No session cookie, or one that isn't a live auth session (unknown, logged out, revoked by a password change, or expired) | HTTP 401 |
| A live auth session | The socket opens, carrying that **account** |

The same cookie name rules as the API apply (`__Host-ts_session`, or
`ts_session` for plain-HTTP `localhost` in development). A browser can't
read a refused upgrade's status, so the app, when a socket fails before
opening, asks `GET /api/me` whether it is still signed in, and if not
leaves the game with "signed out". An upgrade doesn't slide the auth
session's expiry or send the cookie again; the app's `GET /api/me` on load
does.

Client to server:

| Message | Meaning |
| --- | --- |
| `{ t: "join", as, sandbox?, host? }` | First message on a socket. `as` is `"storyteller"`, `"player"` or `"spectator"`. `sandbox: true` creates a [sandbox game](#sandbox-games-and-bots). `host: true` (storyteller only: the client's Host) starts a fresh game under a name whose session has ended (see [Closing empty sessions](#closing-empty-sessions)). Any other field (such as the old `member` credential) makes it a `bad_message`: nobody can name the member they join as. |
| `{ t: "command", id, command }` | Apply an engine `Command` as the joined member. `id` is a client-chosen string (up to 64 characters) or number. |
| `{ t: "ping" }` | Answered with `{ t: "pong", now }`: `now` is the server's clock (ms since the epoch), from which clients work out their offset to it for the storytellers' timer (#245). |
| `{ t: "voiceToken", id, peek? }` | Ask for a token to join the session's voice room as the joined member. `peek: true` asks for the Wraith's hidden connection (#395) instead. Answered with a `voiceToken`. See [Voice](#voice). |
| `{ t: "sandbox", id, action }` | A sandbox game's storyteller drives its bots, or views as one. Answered with a `result`. See [Sandbox games and bots](#sandbox-games-and-bots). |

Server to client:

| Message | Meaning |
| --- | --- |
| `{ t: "welcome", protocol, session, me, voice }` | The join worked; `me` is the engine `Member`; `voice` is whether the server has voice. A `view` follows. |
| `{ t: "view", view, viewingAs? }` | The receiver's own `GameView` (in a sandbox game, a bot's while `viewingAs` names it): after joining, and after a change to the session by anyone that changes what the receiver sees (#158: a change they can't see, such as the storytellers' grimoire or another player's notebook, sends them nothing; `version` alone doesn't count). A socket with over 1 MB still to send gets no views until it has caught up, then the latest one. |
| `{ t: "result", id, ok, error? }` | The outcome of the receiver's command, sent after the views it caused. |
| `{ t: "effect", effect }` | A `notify` effect (a character was sent, a promotion was offered, a storyteller's recall to the town square), only to the member it names. |
| `{ t: "voiceToken", id, ok, url?, token?, identity?, error? }` | The answer to the receiver's `voiceToken`, to that socket only: the LiveKit URL, a token and the identity it names, or `error`: `voice_disabled`, `not_joined`, `unavailable`, or `not_allowed` (a `peek` token for someone who isn't a Wraith listening in). |
| `{ t: "error", code, message }` | A protocol error (below). |

Error codes: `bad_message` (not JSON or not a known shape), `not_joined`
(a command before joining), `already_joined`, and five that end the
connection: `signed_out` (close 4002), `no_session` (4004),
`not_storyteller` (4005), `account_deleted` (4006) and `session_ended`
(4007).

**What the server does with a command.** It runs `apply(state, actor,
command)` with the actor set to the socket's authenticated member; a client
can't name a different actor (#1). On success it sends each connected socket
`view(state, itsMember)`, never anyone else's view, then performs the effects:

- `notify` goes only to its target member's sockets;
- `voteClock` drives a single-shot timer per session that applies `tickVote`
  as `system`, so the vote clock runs on the server;
- `pickClock` likewise drives the pick vote's countdown (#355), applying
  `tickPick` once a second; a session loaded mid-countdown carries on.

A rejected command gets `result` with the engine's error and changes nothing.

#### Voice

Voice chat (#38, [ADR 0001](../docs/adr/0001-server-responsibilities-and-voice.md)
section 6) runs on a separate [LiveKit](https://livekit.io/) server, with one
room per session, named after it. It is optional: without the `LIVEKIT_*`
variables `welcome.voice` is false, `voiceToken` answers `voice_disabled` and
the app hides voice.

- **Who hears whom comes from the engine.** Every view has a `voice` field
  (`engine/voice.ts`): the member's room `identity`, `canPublish`, `hearers`
  (who may hear them) and `hearing` (whom they should hear), from where
  everyone is: the town square or a private conversation.
- **Privacy is enforced by each speaker's own client:** it calls
  `setTrackSubscriptionPermissions(false, hearers)` before publishing and
  after every view, and LiveKit refuses every other subscriber, whatever
  their client does. Server-controlled subscriptions can't work (the spike:
  `spikes/livekit/RESULTS.md`). The accepted gaps: a modified client can
  expose its own voice, and a speaker's slow client keeps an old listener
  for as long as it takes to apply the new list.
- **Tokens** (`server/voice/`) last 5 minutes (LiveKit refreshes them for
  connected clients), name no display name, and allow subscribing, never
  data or metadata. Storytellers and players are their member id and may
  publish their microphone (and their camera while allowed: see Cameras).
  Spectators are **hidden** (no player's client hears of them from
  LiveKit), can't publish, and join as an opaque listener id: players'
  allow lists hold that id, never who it is.
- **The Wraith listening in** (#395, `engine/wraithChats.ts`) joins a
  second time as `PEEK_IDENTITY`: a token for it (`voiceToken` with
  `peek: true`) goes only to a Wraith listening in now, **hidden** and
  unable to publish anything (no microphone, camera or data). Every
  speaker in a night chat with a storyteller and a player allows that
  identity whether or not a Wraith is in play, so allowing it tells
  nobody anything. The server removes it from the room as soon as no
  Wraith who was listening may any more (eyes closed, dawn, the style or
  its character changed), when the Wraith signs out or leaves, and in
  the reconciliation below.
- **Listener ids** are random (`assignListener`, issued when a spectator
  without one asks for a token; everyone gets the views with it before the
  token goes out) and change with every move: the server removes the old
  one from the room, and the client asks for a new token. The old id stays
  in the lists, retired, until the server's prune timer (every minute, on
  the minute, while a session has any) drops all retired ids with
  `pruneListeners`, in an update of their own (#161).
- **Removal from the room.** The server calls LiveKit's `RemoveParticipant`
  (retried once after a second, then logged) when a member's identity or
  right to speak changes (promoted, stepped down, removed from the game),
  at once when they sign out (or their password changes) and it was their
  last socket in the session, and 45 seconds after their last socket
  closes unless they are back. After a role change the client doesn't
  rejoin by itself: the person presses the voice button again, so their
  new identity can't be matched to the old one by timing alone (ADR 0001
  section 7).

- **Reconciliation.** A removed client could come back with a token it
  kept (the one we minted, or a refresh token LiveKit gave it). So the
  server checks who is actually in each voice room: everyone must be the
  *current* voice identity of a member with a socket in the session (or
  whose last socket closed less than 45 seconds ago). Retired listener
  ids, old role identities, signed-out members and strangers are removed.
  - **Webhook** (immediate): `POST /livekit/webhook`, LiveKit's
    `participant_joined` event, verified with the API key and secret (the
    signed `Authorization` header); anything else gets 401. Only served
    when voice is on.
  - **Sweep** (backstop for missed webhooks): every 20 seconds the server
    lists LiveKit's rooms and their participants (`ListRooms`,
    `ListParticipants`) and removes whoever may not be there.

  **Hosting:** LiveKit must be configured to send webhooks to the game
  server, signed with the same key the server uses, and the load balancer
  must route `/livekit/webhook` to the game server:

  ```yaml
  # livekit.yaml
  webhook:
    api_key: <LIVEKIT_API_KEY>
    urls:
      - https://<game server>/livekit/webhook
  ```

  Without webhooks, the sweep alone still removes such clients within 20
  seconds.

- **Cameras** (#129). The view's `voice` also has `canPublishVideo`,
  `viewers` (who may watch the member's camera) and `seeing` (whose cameras
  they watch), from `engine/voice.ts`: by day everyone sees every camera,
  wherever they are; at night only the members of a private conversation
  with a storyteller see each other; spectators never publish; the
  storytellers can turn every camera off (`setCamerasOff`) or one player's
  (`setCameraBlocked`). Clients give each track its own audience
  (`allowedTrackSids`: hearers the microphone, viewers the camera). The
  server enforces who may publish a camera at all with the grant: tokens
  include LiveKit's camera source only while `canPublishVideo` holds, and
  when that changes (nightfall, a switch, leaving the storyteller's chat)
  the server calls `UpdateParticipant` with the new sources, which ends a
  camera already published. Backstops for a modified client or a failed
  call: the `track_published` webhook (a camera published while not
  allowed loses the grant at once), `participant_joined` (a token minted
  before the game changed), and the sweep (anyone with the camera grant or
  a camera track who may not have it, or allowed but missing the grant).
  The same startup grace and one-task-per-session rule apply.

  **One server task per session.** The sweep and the webhook only act on
  rooms whose session is loaded in *this* process, and on nothing in the
  first 2 minutes after it starts. During a deploy the new task runs
  beside the old one without the sessions, and a webhook can reach either
  task; after a restart, members are still reconnecting. Acting then would
  end everyone's voice, so neither does. This assumes each session lives
  in one task at a time, as it does today (sessions are held in memory by
  the task their sockets reach). Running several tasks for the same
  sessions would need sessions to be sticky to a task (and LiveKit
  webhooks routed to that task, or forwarded), or the voice check to read
  presence from shared state such as Postgres or Redis.

**Local LiveKit.** Run a dev server (key `devkey`, secret `secret`) with
Docker:

```shell
docker run --rm -p 7880:7880 -p 7881:7881 -p 7882:7882/udp \
  livekit/livekit-server:v1.14.1 --dev --bind 0.0.0.0 --node-ip 127.0.0.1
```

or with Homebrew: `brew install livekit && livekit-server --dev`. Then start
the game server with it (see `server/.env.example`):

```shell
LIVEKIT_URL=ws://localhost:7880 LIVEKIT_API_KEY=devkey LIVEKIT_API_SECRET=secret \
  DATABASE_URL=postgres://townsquare:townsquare@localhost:55432/townsquare npm run dev:server
```

#### Identity: the account

**The member is the socket's account**: the member id is the account id (a
UUID) and the name is its display name (cut to the engine's 40 UTF-16 units
if it has many emoji). The interim `__s_` credential (`server/identity.js`,
`src/game/identity.ts`) is gone; the app removes the old `playerId` and
`playerSecret` keys from `localStorage` on load.

- **The first `join` as storyteller creates the session** with a new game and
  makes that member its storyteller.
- **Later storyteller joins are refused** (`not_storyteller`) unless the
  member is already a storyteller in the game, e.g. after accepting a
  promotion (#3).
- **Players and spectators join freely** once the session exists; before
  that they get `no_session`. They are added with `addMember` as `system`.
- **Joining again as the same account resumes the same member**, with their
  own kind (a promoted player comes back as a storyteller), from any device:
  signing in on another device *is* the move. Several sockets (tabs,
  devices) can be the same member.

#### Account changes in live games

The hub keeps every open socket by account and by auth session, so account
changes reach live games at once:

- **Display name** (`PATCH /api/me`): the server applies `setMemberName` as
  `system` in every live session where the account is a member, connected
  or not, and everyone there gets a new view, even mid-game or mid-vote. A
  stored session that isn't loaded is corrected when the account next joins
  it.
- **Avatar** (`/api/me/avatar`, #150): the same way with `setMemberAvatar`,
  day or night. A member's `avatar` (`{ src, still }`, or absent) is in
  the views of everyone who may see the member, so a spectator's never
  reaches players.
- **Pronouns** (`PATCH /api/me`, #307): the same way with
  `setMemberPronouns`, day or night. A member's `pronouns` (a string, or
  absent for none) follow the same visibility as the avatar: a spectator's
  never reach players. A join corrects pronouns that changed while the
  session wasn't loaded. They aren't written to game history.
- **Logout** (`POST /api/logout`) closes every socket of that auth session
  (all its tabs) with `{ t: "error", code: "signed_out" }` and close code
  **4002**. The account's other devices stay connected.
- **Password change** (`POST /api/me/password`) revokes the account's other
  auth sessions and closes their sockets the same way (4002, reason
  "Password changed"). This device gets a new token (the old one is
  deleted too); its open sockets move to the new auth session and stay.
- **Operator password reset** (`server/admin.js reset-password`, another
  process) deletes every auth session of the account in a transaction that
  sends `NOTIFY sessions_revoked` with their keys; the server `LISTEN`s and
  closes their sockets (4002, "Password reset").
- **Account deletion** (`DELETE /api/me`, or `server/admin.js
  delete-account`) closes every socket of the account with
  `account_deleted` and close code **4006** and applies the engine's `removeMember` as `system` in
  every live session it is in: loaded ones, and stored ones it is a member
  of (loaded for this). Their seat stays, empty, for the storytellers; the
  game carries on for everyone else. The deletion transaction sends
  `NOTIFY account_deleted`, which the server `LISTEN`s for on a dedicated
  connection (`server/accounts/notify.js`, with `sessions_revoked`), so a
  deletion by the operator tool (another process) reaches live games too.
  The notification names the server that deleted the account through the
  API (`origin`, a random id per process), which skips its own: it has
  removed the member already (#157).
- **Expired or otherwise deleted auth sessions**: on every heartbeat
  (`PING_INTERVAL`) the server checks the auth sessions of its open sockets
  in one query, and closes (4002, "Signed out") those that expired (30
  days unused, or 90 days after login) or were deleted without a
  notification reaching it (another task, or while its listener was
  reconnecting).
- After a logout or password change the member stays in the game
  (disconnected, keeping their seat), as when a tab closes. An upgrade authenticated just before a revocation and
  opened just after it is closed too (revoked sessions are remembered for a
  minute).

#### Sandbox games and bots

A **sandbox game** (#248) is for testing gameplay without a table of
people: its storyteller adds **bots**, puppet players the server drives,
and can see the game as any bot sees it. Only accounts in
`SANDBOX_ACCOUNTS` may host one (everyone in development); `GET
/api/sandbox` tells the app whether to offer "Host a sandbox game".

- **Created as one, for good.** `{ t: "join", as: "storyteller", sandbox:
  true }` creates the session as a sandbox (`view.public.sandbox`), or is
  refused with `sandbox_not_allowed` (close 4009) for an account not on
  the list. The flag is ignored for a session that exists: a normal game
  never becomes a sandbox, and nothing turns a sandbox back.
- **Bots are real members** (`member.bot`, which the engine refuses outside
  a sandbox): players with names ("Bot 1"…) and built-in avatars, with no
  socket, voice or camera. Their commands go through `apply` as the bot,
  exactly like a player's, so every rule and permission holds; their chat
  has its own rate limit. A restart leaves them connected or not as they
  were.
- **`{ t: "sandbox", id, action }`**, answered with a `result`, is how the
  storyteller drives them. `action` is `addBots { count }` (at most 20 in
  the game), `command { bot, command }`, `connect { bot, connected }`,
  `remove { bot }` or `viewAs { bot }` (`bot: null` to see your own view
  again). Each is refused unless the session is a sandbox, the sender is
  a storyteller there, their account is allow-listed, and `bot` is a bot
  (never a real member).
- **View as** sends that socket `view(state, bot)` instead of its own,
  labelled `{ t: "view", viewingAs: bot, view }`; the bot's `notify`
  effects reach it too. It bypasses privacy by design, so it is checked
  again for every view sent (`hub/sandbox.js` `viewerOf`): it ends by
  itself when the bot leaves or the storyteller steps down, and in a game
  that isn't a sandbox no socket gets any view but its own member's.
- **Kept out of history and stats:** a sandbox game's `gameEnded` and chat
  messages aren't written.
  Closing empty sessions applies as usual (bots aren't connections).

#### Presence and expiry

A member is connected while at least one of their sockets is open (several
tabs or devices are fine). When the last one closes the server applies
`setConnected false`; the member, their seat and everything else stay. When
nobody at all is connected, the session closes after `SESSION_TTL` (below).

#### Closing empty sessions

A live session closes for good when nobody at all (players, storytellers,
spectators) has been connected to it for `SESSION_TTL`, 10 minutes by
default (#145). Any connection in that time, even one that hasn't joined
yet, keeps it open, and the 10 minutes start again when the last socket
closes.

- **When.** The stored record keeps `emptySince` (`live_sessions.empty_since`):
  set when the last socket for the session closes (a server shutting down
  writes it as it closes its sockets), cleared when someone joins. Every 30
  seconds the server checks the sessions it holds and those only in the
  store; a session whose `emptySince` is `SESSION_TTL` or more ago, with no
  socket open, closes. A record stored while someone was connected (a server
  that stopped without closing its sockets, or one held by another server
  task during a deploy's overlap) counts from this server's start or its
  last write (`updated_at`), whichever is later, so a game just hosted on
  the new task isn't closed by the old one's sweep.
- **Restarts.** Nothing closes in the first 2 minutes after the server starts
  (`startupGrace`), so clients have time to reconnect: a session whose 10
  minutes ran out while the server was down closes at the end of that grace
  unless someone is back. A restart in the middle of the 10 minutes doesn't
  extend them.
- **Closing.** The session leaves memory and the store (`end`: its row is
  deleted and its name kept in `ended_sessions`); its LiveKit room is
  deleted (`RoomService.deleteRoom`) when voice is configured. Game history
  stays: finished games are already recorded, and a game in progress records
  no result. Chat messages already sent stay in `game_messages`.
- **Afterwards.** Joining it is refused with `session_ended` and close code
  4007, so a client that reconnects after a long sleep (or a stale link)
  doesn't silently land in an empty game under the old name. The name is
  forgotten after 7 days (the hourly sweep).
- **Hosting it again (#281).** A storyteller's Host (`join` with
  `host: true`, sent by the client's Host until its first welcome, never
  on a reconnect) starts a fresh game under the name at once: a new
  `live_sessions` row (new id, version 1, nothing carried over), and the
  name is no longer ended. The old game's history stays under its old
  `live_session_id`. A sandbox game needs the allow-list as usual. A name
  that is live (stored, even one nobody has reconnected to in a restart's
  startup grace) is never taken: Host joins it, and only its storytellers
  may.
- **Races between server tasks.** Every game under a name is its own
  incarnation, its row's id (the store's `key`). The store's `create` takes
  a name in one transaction: insert the row unless the name is stored
  (`ON CONFLICT DO NOTHING`, so of two hosts at once, on any tasks, one
  creates and the other joins that game, refused as a second storyteller),
  then clear the ended name, in a second statement that sees an `end` of
  the previous game that committed while the insert waited on its row.
  Writes (`UPDATE ... WHERE id = key`) and ends (`DELETE ... WHERE id =
  key`) name the incarnation, so a sweep that listed the old game, or a
  late write from a task that held it, can't close or overwrite the game
  hosted since. Game history and chat are written under the incarnation's
  id too, never looked up by name.
- **A game ended under its clients.** If a task holding a game with
  clients connected finds its row gone (another task ended it), it stores
  the same game again under a new key (`session ended elsewhere: stored
  again`), and the clients carry on. If the name was hosted again
  meanwhile, the name is the new game's: the old one leaves memory
  unwritten and its clients get `session_ended` (`session ended elsewhere:
  hosted again`).
- The log line is `session closed` (with `emptyMs`); `voice room deleted`
  follows when there was one. Closing assumes one server task per session,
  like voice enforcement: `end` refuses a session whose stored version is
  newer than the one checked (`session not closed: written elsewhere`).

When no storyteller is connected (the last one disconnected, stepped down or
was removed), a grace timer starts. If no storyteller is back after
`STORYTELLER_GRACE_MS`, the server applies `openStorytellerClaims` as
`system`, and the first player or spectator to send `claimStoryteller`
becomes a storyteller (ADR 0001 section 3). A storyteller who reconnects
first cancels the timer, or closes claims that are already open.

#### Storage

Active sessions live in memory and are written through to a `SessionStore`
(`server/sessions.js`) after changes: `{ state, emptySince, version }`,
where `emptySince` is set only while nobody is connected and `version` grows
with every change (by one per change, so writes may skip numbers).

Writes are **coalesced** (#157): the whole state is one JSONB value, so a
write per change made a chat burst hundreds of writes and MBs of WAL, and a
slow or unreachable database queued a state copy per change without bound.
Now at most one write per session is in flight and one is queued behind it;
the queued one reads the state when it starts, so it writes the latest, and
first waits up to 250 ms (`PERSIST_DELAY` in `hub/sessions.js`) for more
changes: at most 4 writes a second per session. A new session's first write (its row)
doesn't wait, and neither do shutdown, closing a session and `flush()`, so
a deploy loses nothing; a crash loses at most the last 250 ms. A failed
write is counted (`session_write_failures`) and logged at most once a
minute, with how many were not logged since (#258); the next change
writes again. Chat and game history wait only for the session's row to
exist, not for its latest state. A store rejects a write whose version isn't newer
than the stored one (`VersionConflictError`), so a late write never
overwrites a newer state; the server logs it as `stale session write
rejected`. The exception is a server that the session's clients are
connected to: its state is the one they see, so it takes the stored version
and writes its own over it (`session written elsewhere: keeping ours`). A
session loaded from the store marks every member disconnected and restarts
a running vote clock. Once a session has closed, nothing changes or writes
it again (a late write would bring its stored row back).

There are two stores, chosen at start (the log line `session store` says
which):

- **Postgres** when `DATABASE_URL` is set (`server/db/sessions.js`): sessions
  survive restarts and deploys. See [Database](#database).
- **In memory** otherwise: lost on restart. Only the protocol tests use it
  now: without a database there are no accounts, so no live games.

A store implements `get`, `set`, `delete`, `list`, `end`, `endedAt` and
`forgetEnded`; another one can be passed as `createServer({ store })`. A
store never expires anything itself: the server decides when a session
closes ([Closing empty sessions](#closing-empty-sessions)). Every hour the
server forgets the names of sessions that closed over 7 days ago.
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

The pool (`server/db/index.js`) gives up rather than hang when the database
stops answering (#157): waiting for a connection fails after 10 s, and a
statement after 30 s (`statement_timeout`, which migrations lift for their
own run).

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
| `login_throttle` | Login and registration limits per email, email and network, IP, account, or across all clients |
| `known_devices` | Browsers that have logged in to an account (the device cookie's SHA-256); deleted with the account (migration 0002) |
| `live_sessions` | The session store: engine state as JSONB, `version`, `empty_since` (renamed from `expires_at` by migration 0004) |
| `ended_sessions` | Names of sessions that closed in the last 7 days and nobody has hosted again, so joining them answers `session_ended` (migration 0004, #281) |
| `games`, `game_participants`, `game_votes`, `game_ballots` | Finished games. Deleting an account sets `game_participants.account_id` to null and keeps the rows |
| `game_messages` | Every chat message, as sent ([Chat history](#chat-history)). Deleting an account anonymises its rows and keeps them |

#### Game history

When a storyteller sends `endGame`, the engine emits a `gameEnded` effect and
the hub (`perform` in `hub/effects.js`) hands it to
`server/history/writer.js`, which writes the game, its participants, votes and ballots in one transaction (one
multi-row INSERT per table, #157). The
effect holds every character, so it is **never forwarded to a client**. History
points at the session's `live_sessions` row, which is stored before anyone
joins (`create`, #281). `games` is unique on (live session, game number), so a
retried or duplicated record writes nothing. Choices: every member (including
spectators and the storyteller) is a participant, so ballots always have one;
a vote's nominator/nominee is null for a seat nobody held, and a raised hand
from such a seat has no ballot row (`game_votes.count` still includes it);
`started_at` is null; `script` is stored for custom scripts only. A failed
write is logged (`writing game history failed`), counted in the
`history_write_failures` metric, and never affects the live game. Without
`DATABASE_URL` nothing is written (a debug log line).

#### Chat history

Text chat (#112) is recorded as it happens, not at `endGame`: every applied
`sendMessage` emits a `chatMessage` effect, which the hub hands to the
writer's `chatMessage` (a row in `game_messages`, migration 0003), and a
storyteller's `deleteMessage` emits `chatMessageRemoved`, which sets
`removed_at` and `removed_by_account_id` (the text stays in history; the live
game drops it). Both effects name private threads and spectators, so they are
**never forwarded to a client**. So history has every message, even after the
live game keeps only each thread's newest 200, and also for games that never
end. Writes are chained per session after its pending save; a failure is
logged (`recording a chat message failed`) and the message stays in the game.
The account export lists the messages the account sent (no thread ids or
recipients); deleting an account keeps its messages' text under "Deleted
player" and replaces its id in thread names with `deleted-<random>`, finding
those threads by `thread_members` (the ids in the thread name, a generated
column with a GIN index, migration 0006) rather than scanning every message. A
message is unique per (live session, game, thread, number): if the server
lost a session write and the game reuses a number, the new message replaces
the lost one, so a removal marks exactly one row.

### Rate limit and close codes

Each socket has a token bucket: it may send `RATE_LIMIT_BURST` messages at
once, refilled at `RATE_LIMIT_PER_SECOND`. On top of it, each member has a
chat bucket per session, shared by all their sockets: 8 `sendMessage`
commands at once, then one every 2 seconds. A chat message past it is
refused with the result error `slow down: too many chat messages`; the socket
stays open. The server closes sockets with these codes:

| Code | Meaning                         | Client                       |
| ---- | ------------------------------- | ---------------------------- |
| 1001 | Server shutting down            | Reconnects                   |
| 1009 | Message over `MAX_PAYLOAD`      | Reconnects                   |
| 4002 | Signed out: the socket's auth session ended (logout, or a password change elsewhere) | Leaves, shows "signed out" |
| 4003 | Rate limited, or the account already has 5 sockets open on this server (#158) | Reconnects after 3 seconds   |
| 4004 | No such session (nobody hosts it yet) | Retries, shows "waiting" |
| 4005 | Not a storyteller in this session | Leaves, shows the reason   |
| 4006 | The account was deleted         | Leaves, shows "account deleted" |
| 4007 | The session has ended (closed after nobody was connected for `SESSION_TTL`), and nobody has hosted its name again | Leaves, shows "this session has ended" |
| 4008 | A new spectator, and the session already has 50 (#158); spectators already in it rejoin as usual | Leaves, shows "as many spectators as it can take" |
| 4009 | A sandbox game asked for by an account not in `SANDBOX_ACCOUNTS` (#248) | Leaves, shows the reason |

4001 (the relay's "channel already has a host") is no longer used. A socket
with over 8 MB waiting to be sent (a client that stopped reading) is
terminated (#158).

### Logs

The server writes one JSON object per line to stdout. `info` logs connection
lifecycle events (connected, disconnected, rejected, rate limited, timeouts),
sessions created, loaded and closed, and members joining and leaving (by
kind, not id); `debug` adds each command's name and whether it was applied,
and the size of dropped messages. Message payloads (which contain secret
role assignments) and client IP addresses are never logged.

### Accounts API

Accounts (ADR 0002, #67) are served under `/api/` on the same port, from
`server/accounts/`. They need `DATABASE_URL`: without a database every
`/api` endpoint answers `503 {"error":"accounts_unavailable"}` (and `/v2`
is refused with 503). The `/v2` WebSocket authenticates with the same
cookie; see [the engine protocol](#the-engine-protocol-v2session).

| Endpoint | Body | Answer |
| --- | --- | --- |
| `POST /api/register` | `{ email, password, displayName }` | `201 { id, email, displayName }` and the session cookie; `409 email_taken` |
| `POST /api/login` | `{ email, password }` | `200 { id, email, displayName }` and the cookie; `401 invalid_credentials` |
| `POST /api/logout` | `{}` or empty | `204`, the auth session deleted, its sockets closed (4002) and the cookie cleared |
| `GET /api/me` | | `200 { id, email, displayName, avatar, pronouns, verified }` (`pronouns` is `""` for none; `verified`: the email was confirmed by a link mailed to it, #331); `401 not_logged_in` |
| `GET /api/sandbox` | | `200 { allowed }`: whether the account may host [sandbox games](#sandbox-games-and-bots) |
| `PATCH /api/me` | any non-empty subset of `{ displayName, pronouns }` | `200` the account; the member's name and pronouns change in every live game. `pronouns` (#307) are free text of at most 40 characters, checked like display names; `""` clears them. One profile edit, however many fields. `400 invalid_display_name`, `invalid_pronouns`, `invalid_request` (unknown field, not a string, empty body); `429` past the profile edit limit |
| `POST /api/me/avatar` | the image itself, `Content-Type: image/png`, `image/jpeg`, `image/gif` or `image/webp`, at most 2 MB | `200` the account with its new avatar; see [Avatars](#avatars). `400 invalid_image`, `too_many_frames`, `too_long`, `image_too_complex`; `408 timeout` if the image takes over 30 s to arrive; `413 too_large`; `429` past the upload or profile edit limit; `503 avatars_unavailable` without storage, `503 busy` when both processing slots are taken |
| `PUT /api/me/avatar` | `{ builtin }` | `200` the account; `400 invalid_avatar` for an unknown id; `429` past the profile edit limit |
| `DELETE /api/me/avatar` | `{}` | `200` the account, with no avatar; `429` past the profile edit limit |
| `POST /api/me/password` | `{ currentPassword, newPassword }` | `204` and a new session cookie: every other auth session is revoked, and its sockets closed (4002), and this one's token is replaced. `403` for a wrong current password |
| `GET /api/me/export` | | `200`, a JSON download (`Content-Disposition: attachment`) of the account's data; see [export and deletion](#export-and-deletion) |
| `DELETE /api/me` | `{ password }` | `204` and the cookie cleared: the account is deleted; see [export and deletion](#export-and-deletion). `403` for a wrong password, limited per account and IP |
| `GET /api/email` | | `200 { enabled: true }` with [email](#email) on; `404` otherwise |
| `POST /api/password-reset` | `{ email }` | `202 { message }`, the same whether or not an account has the email, and whether or not its address is verified; the link is mailed afterwards, to a verified address only. `400 invalid_email`; `429` past the limits; `404` with email off |
| `POST /api/password-reset/confirm` | `{ token, password }` | `204`: the password is set and every auth session revoked (sockets closed, 4002), nobody signed in. `400 invalid_reset_token` (unknown, used, replaced or expired), `400 invalid_password` (the token still works); `429` past the limit; `404` with email off |
| `POST /api/me/verify-email` | `{}` | `202 { verified: false }`: a new verification link is mailed (the old one stops working); `200 { verified: true }` if the address is verified already. `429` past 3 an hour; `404` with email off |
| `POST /api/verify-email/confirm` | `{ token }` | `200 { verified: true }`; no sign-in needed. `400 invalid_verify_token` (unknown, used, replaced, expired, or for an address the account no longer has); `429` past the limit; `404` with email off |

An account is `{ id, email, displayName, avatar }`, `avatar` being null,
`{ kind: "builtin", id, src, still }` or `{ kind: "upload", src, still }`.
Errors are `{ "error": code, "message": text }`. Every response has
`Cache-Control: no-store`.

**Input.** Bodies are JSON objects of at most 4 KiB (`413` otherwise) with
exactly the listed fields, all strings; anything else is `400`.

- Email: trimmed, NFC, lowercased for the login (`email_normalized`, unique),
  `x@y.z` shape, at most 254 characters. No provider rules (Gmail dots,
  `+tags`). The address as typed is kept for display.
- Password: 8 to 128 characters (code points, after NFC), no composition
  rules; refused if it is one of the 10k most common passwords
  (`server/accounts/common-passwords.txt`, from SecLists, MIT) or the email.
  Longer passwords are refused before any hashing.
- Display name: 1 to 40 characters after trimming, at least one of them
  visible; not unique. Refused: control characters, line and paragraph
  separators, every format character (`\p{Cf}`: bidi overrides and marks,
  zero-width spaces and joiners, soft hyphens, tags) and the blank fillers
  U+115F, U+1160, U+2800, U+3164 and U+FFA0. A zero-width joiner inside an
  emoji sequence (👩‍💻) is allowed.

**Passwords** are hashed with argon2id, m = 64 MiB, t = 3, p = 1, a 16-byte
salt and a 32-byte tag (the `argon2` package, which ships prebuilt binaries
for Linux, macOS and Windows). At most 4 hashes run at once and 200 wait;
past that the API answers `503 busy`. A login whose stored hash has other
parameters rehashes it.

**No account oracle.** Login answers `401 "Incorrect email or password"` for
both an unknown email and a wrong password, and for an unknown email still
verifies the password against a dummy hash with the same parameters, so it
takes as long. Registering a taken email does say so (`409`): with no email
to send a quiet notice to, ADR 0002 accepts that and relies on the
registration limits per IP and /48 and the cap on these answers.

**Throttling** (`login_throttle`, so it survives restarts):

A *client* is an IPv4 address or an IPv6 /64; a *network* is an IPv4
address or an IPv6 /48 (a routed /48 holds 65,536 /64s).

| Key | Limit |
| --- | --- |
| `email:<normalized> net:<network>`, whether or not the account exists | 5 failed logins from that network, then a lock of 1 min doubling to at most 15 min; never permanent. A success clears it; failures are forgotten after a day |
| `email:<normalized>` | 30 logins from all networks, then 30 an hour (bounds the guesses at one account). A **known device** of the account skips it |
| `ip:<client>`, and `ip:<network>` for IPv6 | Logins (and signed-in password checks): 10 a minute, burst 20, per client; 30 a minute, burst 60, per /48. Successful or not |
| `account:<id>` | Password checks by a signed-in account (password change, deletion): 10, then 10 an hour |
| `account:<id> avatar` | Avatar uploads: 10, then 10 an hour |
| `account:<id> profile` | Display name and avatar changes of every kind, together (#159): 20, then 20 an hour. Each reaches every live game the account is in |
| `ip:register:<client>`, `ip:register:<network>` | Registrations: 10 an hour per client (a deploy smoke test registers 2 a run), 20 an hour per /48 |
| `global:register` | 300 registrations an hour from all clients: a safety ceiling far above a real sign-up burst (a game group of 20) |
| `global:email-taken` | 100 `409 email_taken` answers an hour from all clients; past it, a taken email gets `429` instead |

A refused attempt gets `429 too_many_attempts` with `Retry-After`, the
same for known and unknown emails, and its password isn't checked. An
attempt is counted before the password is verified, with the rows locked,
so parallel guesses can't slip past the limit. Stale rows, expired auth
sessions and known devices unused for a year are swept hourly, and a
minute after the server starts (deploys may come more often than hourly).
All of these
can be overridden with `createServer({ accounts: { limits } })` (tests).

**Nobody can keep someone else locked out** (security review). The
escalating lock is per email *and network*, so wrong guesses lock only the
guessing network; a lock on the email alone, which one wrong guess from
anywhere would renew, kept even the right password out for as long as an
attacker liked. The per-email limit across all networks still bounds the
guesses (about 750 a day), and a browser that has logged in to the account
before skips it: a successful login or registration sets a **device
cookie**, `__Host-ts_device=<token>; Path=/; Max-Age=31536000; HttpOnly;
Secure; SameSite=Strict` (`ts_device` for development localhost), kept
after logout; the database stores its SHA-256 in `known_devices`, and
another account's device doesn't count. The trade-off: while an attacker
keeps an email's limit full, its owner can log in from a browser they used
before but not from a new one. Password change and deletion never use the
email's limits, only the account's and the client's, so a signed-in owner
can always change their password or delete their account.

**Sessions.** The cookie is
`__Host-ts_session=<token>; Path=/; Max-Age=2592000; HttpOnly; Secure; SameSite=Strict`.
The token is 32 random bytes; the database stores only its SHA-256, so a
database leak doesn't leak sessions. Sessions expire after 30 days unused:
`last_seen_at` and the expiry move forward (and the cookie is sent again)
at most once an hour. They also end **90 days after login** however often
they are used: the expiry never slides past `created_at` + 90 days. Logging in replaces the session the request came
with. With `NODE_ENV=development`, plain-HTTP requests whose `Host` is
`localhost`, `127.0.0.1` or `[::1]` get a `ts_session` cookie without
`Secure`, since not every browser stores a Secure cookie over HTTP.

**CSRF.** Every non-GET request needs an `Origin` allowed by
`ALLOWED_ORIGINS` (the same check as the WebSocket) and
`Content-Type: application/json`, which a cross-site form can't send
without a CORS preflight; the server never answers one. An avatar upload
needs an `image/png`, `image/jpeg`, `image/gif` or `image/webp`
Content-Type instead, none of which is CORS-safelisted either. Once the app is
served from one hostname (ADR 0002 phase 8), set `ALLOWED_ORIGINS` to
exactly that origin.

### Avatars

Custom avatars (#150) show on a player's seat card and the storytellers'
camera tiles whenever their camera is off, at night too. They belong to the
account (`accounts.avatar`: `builtin:<id>`, `upload:<key>` or null) and
every live game it is in gets them at once (above). Code:
`server/accounts/avatarImage.js` (checks and re-encoding),
`avatarStorage.js` (S3 and local storage), `avatars.js`, and
`engine/avatars.ts` (the built-ins and URLs).

- **Built-ins** ship with the app, `public/static/avatars/<id>.svg`
  (original art; the ids are `BUILTIN_AVATARS` in `engine/avatars.ts`).
- **Uploads** are decoded, never trusted by name or Content-Type: only
  PNG, JPEG, GIF and WebP, recognised by their signature and then decoded
  by libvips (`sharp`), with every other libvips loader (SVG, TIFF, HEIF,
  PDF...) blocked in the server process. They are cropped square from the
  centre, at most 512 px (never enlarged), a JPEG's EXIF orientation
  applied, and written as WebP with no metadata. An animated GIF or WebP
  stays animated (animated WebP; 256 px if 512 would pass 2 MB) within 120
  frames, 20 seconds and 120 M pixels across frames; frames are at most
  4096 x 4096. Each upload is stored twice: `<key>.webp` and
  `<key>-still.webp`, its first frame, which the app shows to people who
  prefer reduced motion. `<key>` is 128 bits of the SHA-256 of the account
  id and the encoded image, so it changes with the content (the objects
  are `Cache-Control: public, max-age=31536000, immutable`) and accounts
  never share an object. At most 2 uploads are decoded at once per server
  (`503 busy` past that), each within 15 seconds. The whole image is read
  first, within 30 seconds (`408 timeout`), so a slow client never holds a
  decoding slot (#159).
- **Where**: with `AVATAR_BUCKET`, a private S3 bucket, key
  `avatars/<name>`. In production CloudFront's `/avatars/*` behaviour
  serves them from the bucket on the site's own origin
  (`infra/site/avatars.tf`), so the CSP's `img-src 'self'` covers them and
  those requests never reach this server; the task role may put, get and
  delete there only. With `AVATAR_DIR` (or in development), a local
  directory. Either way this server serves `GET`/`HEAD /avatars/<name>`
  itself (Vite proxies it like `/api`), streamed from the directory or the
  bucket (#391), so a self-hoster's bucket (AWS S3, or an S3-compatible
  store with `AVATAR_S3_ENDPOINT`: MinIO, Cloudflare R2, ...) needs no CDN
  and can stay private. Only content-hashed names (`<32 hex>.webp`,
  `<32 hex>-still.webp`) are looked up, and only under the directory or
  `avatars/`: anything else, `..` and encoded slashes included, is a 404
  without asking storage. Responses are always `image/webp` (whatever the
  store says), `Cache-Control: public, max-age=31536000, immutable`,
  `nosniff` and `default-src 'none'`, with the store's `ETag` and
  `Last-Modified`; a missing object (S3's 404, or 403 without
  `s3:ListBucket`) is a 404 and a store error a 500.
- **Replacing or removing** an upload deletes its objects; so does
  deleting the account, after the deletion commits (the operator tool too,
  when `AVATAR_BUCKET` or `AVATAR_DIR` is set). A failed delete is logged
  and leaves an orphan, which costs only storage. CloudFront may serve a
  deleted object from its cache until it is evicted or the next deploy's
  invalidation; its URL can't be guessed.
- **In the engine** a member's `avatar` is `{ src, still }` (validated
  against the two URL shapes above), set by the host with `addMember` and
  `setMemberAvatar` (`system` only).

### Export and deletion

ADR 0002 section 7; the code is `server/accounts/export.js` and
`server/accounts/deletion.js`.

**`GET /api/me/export`** returns `{ exportVersion, account, avatar, sessions, games, chatMessages }`:

- `account`: id, email, display name, pronouns (#307, `""` for none),
  created and updated times;
- `avatar`: null, the built-in (`kind`, `id`, URLs), or the upload: its
  URLs, `contentType` (`image/webp`), `data` (the image, base64) and, for
  an animation, `stillData` (its first frame);
- `sessions`: each auth session's created, last seen and expiry times, user
  agent, and whether it made this request;
- `games`: every finished game the account took part in: edition, script,
  times and winner; `you`, its own participant row in full (name, role,
  seat, character, what it was told, alignment, death, result); the other
  `participants` with only their **name as recorded, role and seat**; and
  the `votes` it nominated, was nominated in or voted in, with their
  ballots: every ballot of an open vote (everyone saw the hands), only its
  own of a secret one.

Never exported: the password hash, session and device tokens or their hashes, known devices, the
notebook key, live-session state, other accounts' ids or emails, other
participants' characters, told characters, alignments and results (the
ADR exports only their names; the grimoire reveal isn't recorded, so we
can't tell who saw it), and games the account wasn't in.

**`DELETE /api/me`** needs `{ password }` (the current password, limited per account and IP), the usual `Origin` and JSON checks, and a session. In one
transaction it locks the account, anonymises its `game_participants` rows
(`account_id` null, `name` "Deleted player"; characters, results and votes
stay, so other players' histories still add up), deletes its auth sessions
and its email's and account's `login_throttle` rows, deletes the account
(its known devices go with it) (the email can
register again at once) and sends `NOTIFY account_deleted`. Then its
uploaded avatar is deleted from storage, the
member leaves every live game (above), and the answer is `204` with the
cookie cleared. RDS backups keep the data until they expire.

The operator can do the same, with the same code:

```shell
DATABASE_URL=postgres://... node server/admin.js delete-account someone@example.com
# asks you to type the email again; non-interactively:
DATABASE_URL=postgres://... node server/admin.js delete-account someone@example.com --yes
```

Exit codes: 0 deleted, 1 no such account or a database error, 2 bad usage,
no confirmation, or the typed email didn't match.

### Email

Off by default (#331, the [ADR 0002 addendum](../docs/adr/0002-accounts-and-identity.md#addendum-optional-email-verification-and-password-reset-331)).
With a transport (see [Configuration](#configuration)): **SMTP**
(`SMTP_HOST`, usually `SMTP_USER`/`SMTP_PASSWORD`) or **Amazon SES**
(`EMAIL_TRANSPORT=ses`, `SES_REGION`, the default AWS credential chain),
plus `EMAIL_FROM` and `SITE_URL`, the endpoints above exist, registering
mails a verification link, the app asks unverified accounts to verify, and
its sign-in form shows "Forgot password?". Mail goes through
[nodemailer](https://nodemailer.com/) (`server/accounts/mailer.js`; SES
through `@aws-sdk/client-sesv2`). `--check-config` checks without sending:
for SMTP it connects and logs in; for SES it asks `GetAccount` (sending
enabled, out of the sandbox) and `GetEmailIdentity` (`EMAIL_FROM`'s
address or domain verified).

- **Verification.** `accounts.email_verified_at` (null: unverified; every
  account starts so, including those made before email was on).
  Registering mails `<SITE_URL>/#verify=<token>`, counted only against the
  server's ceiling (past it, no mail; registering still works).
  `POST /api/me/verify-email` sends a new one (3 an hour per account).
  The link works for 48 hours, once, without a sign-in, and only while the
  account still has the address it was mailed to. Unverified accounts can
  do everything verified ones can.
- **Reset.** `POST /api/password-reset` checks the email's shape and the
  limits, then answers `202` **before** looking the account up: the answer
  and its timing are the same for every email. Afterwards, if an account
  has it **and its address is verified**, it gets a new reset token
  (replacing any older one) and an email with `<SITE_URL>/#reset=<token>`.
  The link works once, for 30 minutes; any password change (this,
  `POST /api/me/password`, the operator tool) cancels it. Confirming does
  what the operator's reset does, in one transaction: sets the password
  (same rules), deletes every auth session (`NOTIFY sessions_revoked`),
  forgets known devices, clears login limits.
- **Tokens** (both kinds) are 32 random bytes in the link's `#fragment`,
  which browsers never send to a server or in a `Referer`; the app takes
  it and clears it from the address bar at once. `email_tokens` keeps only
  their SHA-256, the purpose and the address mailed, one of each purpose
  per account. The hourly sweep deletes expired ones.
- **Emails** are plain text and simple HTML, the site name (`SITE_NAME`)
  escaped.
- **Limits** (`login_throttle`): reset requests per client 5 then 5/hour,
  per IPv6 /48 10 then 10/hour, per email from every client 3 then 3/hour
  (keyed by the email whether or not an account has it, so a 429 says
  nothing); verification resends 3 then 3/hour per account; links used per
  client 10 then 10/hour (per /48, 20), each kind; and 100 emails an hour
  of every kind from the whole server.
- **Logs:** `verification email sent`, `email verified`, `password reset
  email sent`, `password reset not sent` (`reason`: `unknown` or
  `unverified`), `password reset throttled`, `sending a ... email failed`
  (with the provider's error); never an address or a token.

### Operator tool: resetting a password

Unless the server sends [email](#email) (and the address is verified), a
forgotten
password is reset by someone with access to the database (ADR 0002 section
3):

```shell
DATABASE_URL=postgres://... node server/admin.js reset-password someone@example.com
# or, non-interactively (one trailing newline is dropped):
printf '%s' "$NEW_PASSWORD" | DATABASE_URL=postgres://... \
  node server/admin.js reset-password someone@example.com --password-stdin
```

It prompts twice for the new password without echoing it, applies the
same password rules as the API, and in one transaction sets it, deletes
every auth session of the account (logging it out everywhere; a running
server hears of it through `NOTIFY sessions_revoked` and closes their
sockets at once), forgets its known devices, clears its login limits and
cancels any emailed reset link. Exit codes: 0 done, 1 no such account or a database
error, 2 bad usage or a refused password. Tell the user the new password
over a channel you trust, and ask them to change it.

### Operator tool: finding account ids

`SANDBOX_ACCOUNTS` lists account ids. To find them without signing in as
anyone:

```shell
DATABASE_URL=postgres://... node server/admin.js list-accounts
DATABASE_URL=postgres://... node server/admin.js whoami someone@example.com
```

`list-accounts` prints every account's id, email, creation time (UTC) and
display name, oldest first; `whoami` prints the id of the account with that
email (any capitalisation), alone on a line, or exits 1 if there is none.
In the Docker Compose stack (`deploy/compose/`), run any of the admin
commands in the server's container, which has `DATABASE_URL` already:
`docker compose exec server node admin.js list-accounts`.

### HTTP endpoints

- `/api/*`: the [accounts API](#accounts-api).
- `GET /avatars/<key>.webp`, `GET /avatars/<key>-still.webp`: uploaded
  [avatars](#avatars), only with local storage (`AVATAR_DIR` or
  development); in production CloudFront serves them from S3.

- `GET /healthz`: `200 {"status":"ok"}`, or `503` while shutting down.
- `GET /metrics`: Prometheus metrics, only when `METRICS_TOKEN` is set, and
  only with `Authorization: Bearer <METRICS_TOKEN>` (401 otherwise):
  `players_concurrent` (open sockets), `sessions_concurrent`,
  `messages_incoming`, `messages_outgoing`, `bytes_outgoing` (bytes sent
  over game sockets, labelled `type`, the message's `t`, #257), `commands_applied`,
  `commands_rejected`, `session_writes` and `session_write_failures`
  (coalesced session writes, #157), `connection_terminated_spam`,
  `connection_terminated_timeout`, `internal_errors` (bugs caught
  instead of crashing the server, labelled `where`: `message`,
  `disconnect`, `timer`, `account`, `voice` or `shutdown`; each closes only the socket
  concerned with 1011, or drops the timer),
  `connection_terminated_backlog` and `connection_refused_sockets` (#158),
  `background_job_duration_seconds` and `background_job_failures` (labelled
  `job`: `heartbeat`, `auth sessions`, `hourly sweep`, `session sweep`,
  `voice sweep`; server/scheduler.js runs them, never two runs of one job
  at once). The relay's `channels_concurrent`,
  `channel_sockets`, `connection_terminated_host` and
  `connection_terminated_player_validate` are gone.
  Failures the live game survives: `chat_history_failures` (a chat message
  or removal not recorded in history), `voice_remove_failures` and
  `voice_camera_failures` (a LiveKit change that failed twice), #160.
- Everything else: 404.

### Using it from code

`createServer(options)` in `server.js` starts a server and resolves to
`{ port, close() }`. `close()` resolves once every socket has closed, the
pending store writes have finished and the database pool (if any) is closed.
The tests in `tests/server/` use it with `port: 0`: the transport protections
(origins, URLs, payload size, rate limit, logs, HTTP) and the store and
migration tests at the top level, the protocol in `tests/server/v2/`, the
accounts API and the operator tool in `tests/server/accounts/` (with
`createServer({ accounts: { now, hasher, argon2 } })` to step the clock,
spy on the hasher and use cheap argon2 parameters).

Protocol tests run without a database: `createServer({ authenticate })`
replaces the session-cookie lookup of `/v2` upgrades (with
`testAccounts()` from `tests/server/helpers.js`, a `test-account=<token>`
cookie). **It exists for tests only**; `index.js` never sets it.
`tests/server/v2/auth.test.js` covers the real cookie on Postgres: refused
handshakes (no cookie, a bad one, an expired or logged-out one, another
origin), the member being the account, renames reaching other members, and
logout and password changes closing sockets, and the periodic check closing
expired or deleted sessions' sockets. The
Postgres tests need `TEST_DATABASE_URL` (see `tests/README.md`).
