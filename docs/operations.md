# Operating a self-hosted Town Square

Running an instance after it is up: admin tasks, backups, upgrades,
security, sizing, LiveKit networking, monitoring and troubleshooting. Setup
is in [self-hosting.md](self-hosting.md) and
[`deploy/compose/README.md`](../deploy/compose/README.md).

Commands assume the Docker Compose stack and are run in `deploy/compose/`.
AWS equivalents are linked from [`infra/README.md`](../infra/README.md).

Contents: [Accounts and the admin tool](#accounts-and-the-admin-tool) ·
[Backups and restore](#backups-and-restore) ·
[Upgrades and rollback](#upgrades-and-rollback) ·
[Security checklist](#security-checklist) ·
[Sizing and cost](#sizing-and-cost) ·
[LiveKit networking](#livekit-networking) ·
[Monitoring](#monitoring) · [Troubleshooting](#troubleshooting)

## Accounts and the admin tool

Live games need accounts. People **register themselves** in the app; there
is no admin role and no admin page. Unless you set up
[email](self-hosting.md#email) (off by default), a forgotten password
cannot be reset by email. The operator (whoever can run
commands on the server) uses `server/admin.js`, which is in the image at
`/app/server` and reads `DATABASE_URL` from the container's environment.

Reset a password (prompts twice, not echoed; needs a terminal):

```shell
docker compose exec server node admin.js reset-password someone@example.com
```

Non-interactively:

```shell
printf '%s' "$NEW_PASSWORD" | docker compose exec -T server \
  node admin.js reset-password someone@example.com --password-stdin
```

It sets the new password (same rules as registration), logs the account out
everywhere (a running server closes its sockets at once), clears its
login lock and cancels any emailed reset link. Give the user the new password over a channel you trust and ask
them to change it. Exit codes: 0 done, 1 no such account or database error,
2 bad usage or a refused password.

Delete an account (history is anonymised as "Deleted player", the email can
register again, an uploaded avatar is removed):

```shell
docker compose exec server node admin.js delete-account someone@example.com
# asks you to type the email again; add --yes to skip that
```

**Finding account ids**, for `SANDBOX_ACCOUNTS` (accounts allowed to host
sandbox games with bots). Either list them:

```shell
docker compose exec postgres psql -U townsquare -c 'select id, email from accounts'
```

or sign in and open `https://<SITE_DOMAIN>/api/me` in the same browser and
copy `id`. Put the ids, separated by commas, in `SANDBOX_ACCOUNTS` in `.env`
and run `docker compose up -d`.

**Email** (optional, `SMTP_*` or `EMAIL_TRANSPORT=ses`;
[set-up](self-hosting.md#email)). The server logs `verification email
sent`, `email verified`, `password reset email sent`, `password reset not
sent` (with the reason, `unknown` or `unverified`) and `password reset
throttled`, never an address; and `sending a password reset email failed`
or `sending a verification email failed` with the provider's error. If
people say the email never came: run `--check-config`, look for that error,
and check the provider's dashboard and the recipient's spam folder (SPF and
DKIM for the `EMAIL_FROM` domain). A reset link goes only to a **confirmed**
address: someone who never confirmed theirs gets no reset email (the app
says the same either way), so reset it with `reset-password` above, and ask
them to confirm their address from their account window. Reset links
expire after 30 minutes, verification links after 48 hours; a new request
replaces the previous link.

## Backups and restore

**What is stored where**

| Where | What |
| --- | --- |
| Postgres (`postgres-data` volume) | Accounts (password hashes, display names), login sessions, live game state, finished-game history, chat history, avatar metadata |
| `avatars` volume (`AVATAR_DIR`, `/data/avatars` in the container) | Uploaded avatar images |
| `caddy-data` volume | TLS certificates; losing it only means new certificates (Let's Encrypt allows 5 duplicates a week) |
| `.env` | Your secrets (database password, LiveKit key and secret); keep a copy somewhere private |

**Back up Postgres.** A nightly dump with cron (as a user in the `docker`
group; `mkdir backups` first):

```cron
15 4 * * * cd /path/to/townsquare/deploy/compose && docker compose exec -T postgres pg_dump -U townsquare -Fc townsquare > backups/townsquare-$(date +\%F).dump && find backups -name '*.dump' -mtime +14 -delete
```

Copy the dumps off the machine; a backup on the same disk is not a backup.

**Back up avatars** (small; optional, since a missing avatar only falls back
to the built-in one):

```shell
docker compose exec -T server tar -C /data -cf - avatars > backups/avatars-$(date +%F).tar
```

**Restore** into an empty stack (a fresh `docker compose up -d postgres`):

```shell
docker compose up -d postgres
docker compose exec -T postgres pg_restore -U townsquare -d townsquare --clean --if-exists < backups/townsquare-YYYY-MM-DD.dump
docker compose up -d
```

To restore avatars: `docker compose exec -T server tar -C /data -xf - < backups/avatars-YYYY-MM-DD.tar`.
Test a restore on a spare machine now and then.

Live games in progress are in Postgres too, so a restore brings back the
game state as of the dump.

## Upgrades and rollback

**Upgrading**

1. Read the release's notes (GitHub Releases, or `CHANGELOG.md`), especially
   any "Hosters:" line: those are changes you must act on (a renamed
   setting, a new volume).
2. Take a dump (above).
3. Set `TOWNSQUARE_VERSION` in `.env` to the release tag (for example
   `v2026.12.19-2314`), or leave it at `latest`.
4. `docker compose pull && docker compose up -d`.

The server applies pending database migrations when it starts. Live games
survive the restart: the server writes sessions on shutdown and players
reconnect on their own. If you also build from source (`--build`), update
your checkout first.

**Rollback.** Migrations are **forward-only**: the runner applies each file
once, records a checksum and refuses to start if an applied migration was
edited or deleted; there are no down-migrations. So:

- Rolling back to an older image is safe only if the release you are leaving
  added no migration. The release notes and `server/migrations/` show that.
  An older server running against a newer schema may work or may not.
- If it added one, the safe way back is: stop the stack, restore the dump
  you took before the upgrade, set `TOWNSQUARE_VERSION` to the old tag and
  start it. You lose whatever happened after the dump.

Other things to know: `POSTGRES_PASSWORD` is only applied when the database
volume is first created ("Changing the database password" in the Compose
README), and Caddy, LiveKit and Postgres images are pinned in `compose.yaml`
and overridable in `.env`.

AWS: [Rolling back](../infra/README.md#rolling-back).

## Security checklist

- **HTTPS only.** The session cookie is `Secure`; plain HTTP between Caddy
  and the server is for that hop only. Never publish port 8001.
- **`ALLOWED_ORIGINS` exact.** Compose defaults it to `https://<SITE_DOMAIN>`.
  Do not widen it to `*` patterns you do not control; it is what stops other
  sites from opening sockets as your players.
- **`TRUST_PROXY` set to the number of proxies in front** (`1` in the
  Compose stack, which sets it). Too low and everyone shares one rate limit;
  too high and clients can choose their own address.
- **Never `NODE_ENV=development` on a public server.** It relaxes cookies,
  origins and sandbox access. The image and Compose use `production`.
- **Postgres is not exposed.** The Compose file publishes no database port;
  keep it that way (and use a strong `POSTGRES_PASSWORD`).
- **Keep `.env` private** (it holds the database password and LiveKit
  secret) and out of Git.
- **LiveKit key and secret strong and private**:
  `openssl rand -hex 8` and `openssl rand -hex 32`. Keep 7880/tcp and
  5349/tcp closed to the internet.
- **`METRICS_TOKEN`**: if you set it, make it long and random
  (`openssl rand -hex 32`); `/metrics` is otherwise off.
- **`SANDBOX_ACCOUNTS`** only for people you trust; `*` is refused in
  production.
- **Email** (only if you switch it on): `SMTP_TLS=starttls` or `tls` for
  any SMTP server across a network, a sender domain with SPF and DKIM, and
  an SMTP login (or AWS role) that can only send mail. Whoever controls a
  player's confirmed mailbox can reset their password, so the mailbox is
  now part of their account.
- **Headers.** The server sends the CSP, HSTS, `X-Frame-Options: DENY`,
  `Referrer-Policy`, `Permissions-Policy` and the rest on every response
  when it serves the app (`securityHeaders.js`). If you put another proxy in
  front, do not strip them; do not compress or cache `/api` or `/v2`.
- **Firewall:** open 80/tcp and 443/tcp (and 7881/tcp and 7882/udp with
  voice); nothing else. Docker publishes ports around some host firewalls
  (ufw), so check from outside with a port scan.
- **Keep it updated:** new releases carry security fixes ([upgrading](#upgrades-and-rollback));
  update the host's OS and Docker too.
- **Back up** ([above](#backups-and-restore)).

## Sizing and cost

One server process handles a few concurrent games comfortably.

| Part | Rough need |
| --- | --- |
| Game server | about 0.25 vCPU and 256 to 512 MB for a few concurrent games |
| Postgres | small: 256 to 512 MB; the database stays small (JSON game state, history) |
| Caddy | negligible |
| LiveKit, voice only | a fraction of a vCPU for 15 players; 1 GB is plenty |
| LiveKit, with cameras | the load check in `spikes/livekit/RESULTS.md` put 15 cameras at 0.65 to 3 vCPUs; plan 2 sustained vCPUs for several players with video |

Tier A, everything on one box: **2 vCPU and 2 GB is plenty for text and
voice**; 4 vCPU and 4 GB if games regularly use cameras. Typical VPS prices
for that are about USD 5 to 25 a month. Bandwidth: audio is about
40 kbit/s per stream a listener receives, so a 3-hour game of 15 players is
roughly 10 GB; cameras are far more (about 15 to 20 GB an hour for 15
players watching small tiles). Check your host's included transfer.

For comparison, the AWS setup costs roughly USD 60 a month for the site
plus about USD 60 for LiveKit while "on", less with power modes: the tables
and the LiveKit instance sizes are in
[`infra/README.md`](../infra/README.md#cost-rough-usdmonth-ca-central-1-light-traffic).
Those are rough figures for one region, not a quote.

## LiveKit networking

Voice and video use [LiveKit](https://livekit.io/). In the Compose stack it
runs with the `voice` profile on the host's network.

- **A stable public IP.** WebRTC puts the server's public address in its ICE
  candidates. LiveKit finds it with STUN; set `LIVEKIT_NODE_IP` (and
  `LIVEKIT_USE_EXTERNAL_IP=false`) if it finds the wrong one.
- **Ports.** 443/tcp (signalling over WSS at `LIVEKIT_DOMAIN`, and TURN over
  TLS at `TURN_DOMAIN`, both through Caddy by SNI), **7881/tcp** (media over
  TCP) and **7882/udp** (media over UDP, a single-port mux). Keep 7880/tcp
  and 5349/tcp closed. Plain TURN over UDP is off unless you set
  `LIVEKIT_TURN_UDP_PORT` (and open that port).
- **TURN/TLS on 443** lets people on strict firewalls that only allow HTTPS
  connect through a relay.
- **DNS:** records for `LIVEKIT_DOMAIN` and `TURN_DOMAIN`, pointing at the
  machine.
- **Webhook.** LiveKit posts to `https://<SITE_DOMAIN>/livekit/webhook`,
  signed with the API key; the Compose file wires this up (and maps your
  domain to the loopback address for LiveKit so the call stays on the box).
- **UDP buffers.** Raise them or LiveKit warns and may drop packets:
  `net.core.rmem_max` and `net.core.wmem_max` at 5242880 or more (the
  command is in the Compose README).
- **ufw and other host firewalls** that filter container-to-host traffic
  need to allow the Docker network (`DOCKER_SUBNET`) to reach 7880 and 5349
  (Compose README).
- **Behind CGNAT** (many home and mobile connections, no port forwarding):
  you generally cannot host LiveKit. Host the game on that machine if you
  like, and use [LiveKit Cloud](https://livekit.io/cloud) (it has a free
  tier) or a small VPS for LiveKit. For these, set the three `LIVEKIT_*`
  variables on the server to the remote LiveKit and its key and secret, and
  point that LiveKit's webhook at `https://<SITE_DOMAIN>/livekit/webhook`
  (step by step for LiveKit Cloud:
  [`deploy/paas/livekit-cloud.md`](../deploy/paas/livekit-cloud.md)).
  The Compose `voice` profile is for the case where LiveKit runs on the same
  machine.

AWS equivalents and the reasoning (Elastic IP, security group, TURN relay
range) are in [`infra/README.md`](../infra/README.md#voice-livekit).

## Monitoring

- **Uptime:** `GET https://<SITE_DOMAIN>/healthz` answers `200
  {"status":"ok"}` (and `503` while the server is shutting down). Point
  an uptime checker at it. The Compose file uses it for the container health
  check (`docker compose ps`).
- **Metrics:** set `METRICS_TOKEN`; then
  `GET https://<SITE_DOMAIN>/metrics` with `Authorization: Bearer <token>`
  returns Prometheus metrics (`players_concurrent`, `sessions_concurrent`,
  `session_write_failures`, `internal_errors`, `commands_rejected`, ... the
  list is in [`server/README.md`](../server/README.md#http-endpoints)). A
  Prometheus scrape config:

  ```yaml
  scrape_configs:
    - job_name: townsquare
      scheme: https
      metrics_path: /metrics
      authorization:
        type: Bearer
        credentials: <your METRICS_TOKEN>   # or credentials_file:
      static_configs:
        - targets: ['play.example.com']
  ```

  Useful alerts: `session_write_failures` or `internal_errors` increasing,
  `background_job_failures` increasing, `/healthz` failing.
- **Logs:** `docker compose logs -f server`. One JSON object per line;
  message payloads and IP addresses are never logged. Lines worth watching
  for:
  - `saving session failed` (error level; the database is unreachable or
    erroring; at most one per minute, with how many were suppressed;
    counted by `session_write_failures`). Games continue in memory but a
    crash now would lose recent changes.
  - `stale session write rejected` (warning; a write older than what is
    stored, so it was dropped; normal rarely, a sign of two servers sharing
    a database if frequent: see [one instance only](self-hosting.md#one-server-instance-only)).
  - the first `configuration` line, to check what the server really runs
    with.
  - LiveKit warnings about UDP buffers (`docker compose logs livekit`).

## Troubleshooting

**"Live games are unavailable" in the app, `/api` answers
`503 accounts_unavailable`.** The server has no `DATABASE_URL` (or cannot
use it). In Compose it is set for you: check `docker compose ps` (is
`postgres` healthy?) and `docker compose logs server` for the migration or
connection error. A wrong `POSTGRES_PASSWORD` after the volume was created
is a common cause: see "Changing the database password" in the Compose
README.

**WebSocket fails with 401, or you cannot stay signed in.** Check, in
order: the site is opened over **https** on the exact address in
`ALLOWED_ORIGINS` (the server checks the `Origin` first and answers 401
for an unknown one); the browser accepts cookies (the cookie is `Secure`,
so plain HTTP never works); the proxy passes `/v2` WebSocket upgrades and
`Cookie` headers through; you are not mixing hostnames (`www.` vs bare).

**Everyone shares one rate limit (per-IP limits on the accounts API trip for the whole group).**
`TRUST_PROXY` is `0` but a proxy is in front, so every client looks like the
proxy's address. Set it to the number of proxies (`1` for Caddy; the server
warns at start when it is `0`).

**Voice connects but there is no audio** (or people cannot join the room).
Almost always UDP: 7882/udp (and 7881/tcp) blocked by a cloud firewall or
security group, or by the host's firewall; the wrong public IP in ICE
candidates (set `LIVEKIT_NODE_IP`); CGNAT; or a network that only allows
HTTPS, which needs `TURN_DOMAIN` working on 443. Check the ports from
outside the machine, and `docker compose logs livekit`.

**The app does not show voice.** `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET`
are not set, so voice is off. In Compose, setting them in `.env` is what
turns it on (with `COMPOSE_PROFILES=voice` to start LiveKit).

**Avatar upload answers 503 `avatars_unavailable`.** No storage: neither
`AVATAR_DIR` nor `AVATAR_BUCKET` is set. The image and Compose set
`AVATAR_DIR=/data/avatars`; if you run the image yourself, set it and mount
a volume there. Built-in avatars work either way.

**Caddy cannot get a certificate.** DNS must point at the machine and ports
80 and 443 must be reachable from the internet; check
`docker compose logs caddy`. Do not delete the `caddy-data` volume.

**The container exits at start with a configuration error.** The server
refuses unsafe settings: `NODE_ENV=production` without `ALLOWED_ORIGINS`,
`SANDBOX_ACCOUNTS=*`, no TLS mode, or `STATIC_DIR` without an `index.html`.
The message names the variable.

**After an upgrade the server will not start with a migration error.**
An applied migration is never allowed to change; this means the database
and the image disagree (for example you downgraded after a migration, or
restored a dump from a newer release). See [rollback](#upgrades-and-rollback).

**Games vanish after a restart.** Sessions close after `SESSION_TTL`
(10 minutes by default) with nobody connected; that is by design. A session
with people connected survives restarts.
