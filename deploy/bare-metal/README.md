# Self-hosting without Docker

Run Town Square directly on a Linux server: Node.js, Postgres and Caddy
installed from your distribution, the game server and (optionally) LiveKit
as systemd services. It is the same setup as the
[Docker Compose stack](../compose/README.md) (read its first paragraphs and
[the overview](../../docs/self-hosting.md) for what each part does), without
the containers. Examples are for Debian or Ubuntu; other distributions
differ only in package names.

This path is **best effort**: Compose is the supported one, and CI tests only
that. Everything below is checked against the server's code and was run end
to end except for the parts that need a public domain (Let's Encrypt) and,
for voice, a public IP address.

```
browser --HTTPS/WSS 443--> Caddy --plain HTTP 127.0.0.1:8001--> game server --> Postgres
                                                                      \--> avatars on disk
(voice) browser --WSS 443--> Caddy --> LiveKit 127.0.0.1:7880
        browser --7881/tcp, 7882/udp--> LiveKit
```

## You need

- A Linux machine with systemd (2 vCPU and 2 GB are plenty), root access, a
  domain whose DNS record points at it, and ports **80/tcp** and **443/tcp**
  open to the internet.
- **Node.js 22.18 or newer** to run the server (and to build the app). The
  server `require()`s the TypeScript engine directly, which needs Node's
  type stripping, unflagged from 22.18. Check with `node -v`. Debian and
  Ubuntu's own packages are older: use [NodeSource](https://github.com/nodesource/distributions)
  (`setup_22.x` or newer) or another Node 22+ source. The server's
  dependency `argon2` ships prebuilt binaries for glibc on x64 and arm64;
  on Alpine (musl) or another architecture `npm ci` needs a C++ compiler.
- **Postgres 17** (what Compose and CI use; the server needs no extension).
- **Caddy 2** for HTTPS, or another proxy that terminates TLS and passes
  WebSocket upgrades (see [Using another proxy](#using-another-proxy)).
- `git` (the build fetches the character icons from GitHub).

```shell
sudo apt install git postgresql debian-keyring debian-archive-keyring apt-transport-https
# Node 22+: from NodeSource, then
sudo apt install nodejs
# Caddy: follow https://caddyserver.com/docs/install#debian-ubuntu-raspbian
```

(Debian 13 and Ubuntu 25.04 and newer package Postgres 17. On older releases
add the [PostgreSQL apt repository](https://www.postgresql.org/download/linux/ubuntu/)
and install `postgresql-17`.)

## 1. A user and the code

The server runs as its own user, which owns nothing but its data folder:

```shell
sudo useradd --system --home-dir /var/lib/townsquare --shell /usr/sbin/nologin townsquare
sudo git clone https://github.com/mittonface/townsquare.git /opt/townsquare
cd /opt/townsquare
sudo git checkout v2026.12.19-2314      # a release tag; see the GitHub Releases
```

Use the newest release tag, not a branch: `main` is what is released, but a
tag is what you can name when you want to go back. The code must stay in one
checkout: the server loads `engine/` next to `server/`.

## 2. Build the app

The built app (`dist/`) is plain files that the server serves. Build it on
this machine, or on another one with the same checkout and copy `dist/` over.

```shell
cd /opt/townsquare
sudo VITE_SITE_URL=https://play.example.com npm ci
sudo VITE_SITE_URL=https://play.example.com npm run build
```

`npm run build` fetches the character icons (pinned in `assets.lock.json`),
then runs Vite, and writes `dist/`. `VITE_SITE_URL` is the address in the
page's link-preview (`og:`) tags; leave it out and they name the upstream
site (the app works the same). `VITE_SOURCE_URL` and `VITE_COMMUNITY_URL`
are the other build-time settings
([self-hosting.md](../../docs/self-hosting.md#configuration)). Building takes
a few minutes and about 2 GB of memory; on a small machine build elsewhere
and copy `dist/`.

Then install the server's own dependencies (a separate package, without the
development ones):

```shell
cd /opt/townsquare/server
sudo npm ci --omit=dev
```

The files are owned by root and only read by the `townsquare` user, which is
what you want.

## 3. Postgres

Make a user and a database (use your own password, letters and digits only
because it goes into a URL: `openssl rand -hex 24`):

```shell
sudo -u postgres psql <<'SQL'
CREATE USER townsquare WITH PASSWORD 'CHANGE-ME';
CREATE DATABASE townsquare OWNER townsquare;
SQL
```

The default Postgres configuration listens on `localhost` only and accepts
password logins from there (`scram-sha-256`), which is what the server uses
(`127.0.0.1`). Don't open port 5432 to the internet. The server creates its
tables itself when it starts (`server/migrations/`); there is nothing to
load.

## 4. Configure the server

```shell
sudo install -d -m 0750 -o root -g townsquare /etc/townsquare
sudo install -m 0640 -o root -g townsquare /opt/townsquare/deploy/bare-metal/townsquare.env.example /etc/townsquare/townsquare.env
sudoedit /etc/townsquare/townsquare.env
```

Set at least `ALLOWED_ORIGINS` (your site, `https://play.example.com`) and
the password in `DATABASE_URL`. The file is commented; what it sets:

| Variable | Value here | Why |
| --- | --- | --- |
| `NODE_ENV` | `production` | Requires `ALLOWED_ORIGINS`; refuses `SANDBOX_ACCOUNTS=*` |
| `PORT` | `8001` | Where the server listens, for Caddy |
| `TLS` | `off` | Plain HTTP for the proxy hop on this machine. The server refuses to start in production without `TLS=on` (with certificate files) or `TLS=off`. Browsers must always reach the site over HTTPS; the cookie is `Secure` |
| `TRUST_PROXY` | `1` | One proxy (Caddy) in front, so per-IP limits see each player |
| `ALLOWED_ORIGINS` | `https://play.example.com` | Pages allowed to sign in and open live-game sockets |
| `DATABASE_URL` | `postgres://townsquare:...@127.0.0.1:5432/townsquare` | Accounts and live games; migrated on start. Without it the server runs but live games answer 503 |
| `STATIC_DIR` | `/opt/townsquare/dist` | The built app, served by the server on the same origin as the API. The server refuses to start without an `index.html` there; restart after rebuilding |
| `AVATAR_DIR` | `/var/lib/townsquare/avatars` | Uploaded avatars, served at `/avatars/`. Without it uploads answer 503 |

All server variables, rate limits and timers: the table in
[`server/README.md`](../../server/README.md#configuration). The same page,
the API and the `/v2` WebSockets must come from one origin; that is why the
server serves the app itself
([why](../../docs/self-hosting.md#the-same-origin-requirement)).

**Avatars.** `StateDirectory=townsquare` in the unit creates
`/var/lib/townsquare` owned by the `townsquare` user (mode 0755) every time
the service starts, and the server creates `avatars/` inside it when the
first picture is uploaded. If you point `AVATAR_DIR` elsewhere, that
directory (or its parent, if it doesn't exist yet) must be writable by the
`townsquare` user, and the unit's `ProtectSystem=strict` makes everything
else read-only to it, so add the path to `ReadWritePaths=` in the unit.
Avatars are served by the server, not by Caddy.

### Check it

Before starting anything, check the whole configuration. It reads the same
environment as the service, so load the file the way systemd does:

```shell
sudo -u townsquare bash -c 'set -a; . /etc/townsquare/townsquare.env; set +a; cd /opt/townsquare/server && node index.js --check-config'
```

It prints one line per check (settings, built app, database and its
migrations, avatars, voice) and exits 0 if the server would start, 1 if
something must be fixed, each problem with a `fix:` line. It changes nothing,
except that it writes and deletes a probe file in the avatar directory.
(Sourcing the file in a shell needs values without spaces or `$`.)

## 5. Run the server

```shell
sudo install -m 0644 /opt/townsquare/deploy/bare-metal/townsquare.service /etc/systemd/system/
sudo systemctl daemon-reload
sudo systemctl enable --now townsquare
curl -fsS http://127.0.0.1:8001/healthz
journalctl -u townsquare -f
```

`/healthz` answers once the server is up. The log is one JSON line per event;
the first is the server's effective configuration (never a secret), and
`"level":"warn"` lines are likely mistakes: `jq` or `grep warn` finds them.
`node` must be where the unit says (`/usr/bin/node`): change `ExecStart=` if
`command -v node` prints something else (a Node installed in your home
directory is not visible to a unit with `ProtectHome=true`).

Run **exactly one** server process: sessions are held in its memory and
written through to Postgres. Never start a second one
([why](../../docs/self-hosting.md#one-server-instance-only)).

## 6. Caddy

```shell
sudo cp /opt/townsquare/deploy/bare-metal/Caddyfile /etc/caddy/Caddyfile
sudoedit /etc/caddy/Caddyfile            # your domain(s), and optionally your email
sudo systemctl reload caddy
```

The example proxies the site to `127.0.0.1:8001` and compresses responses
(the server doesn't). Caddy proxies WebSockets, and gets a certificate on the
first request; ports 80 and 443 must be open (`sudo ufw allow 80,443/tcp` if
you use ufw). Open `https://play.example.com`, create an account (there is
no admin role: accounts register themselves) and host a game.

Delete the `livekit.` block if you don't want voice.

## Voice and video (optional)

Needs a **public IP address** on this machine (not behind a NAT without port
forwarding), one more DNS record and two more ports; read
[LiveKit networking](../../docs/operations.md#livekit-networking). On a
machine without them, use LiveKit Cloud instead:
[`deploy/paas/livekit-cloud.md`](../paas/livekit-cloud.md) (its steps for the
server's `LIVEKIT_*` variables and the webhook apply as they are).

1. Point `livekit.example.com` at the machine (a record next to the site's).
2. Open **7881/tcp** and **7882/udp** in the firewall. Keep 7880 closed:
   only Caddy reaches it (on `127.0.0.1`).
3. Install LiveKit: its [install script](https://docs.livekit.io/home/self-hosting/local/)
   (`curl -sSL https://get.livekit.io | bash`) puts `livekit-server` in
   `/usr/local/bin`, or download a binary from its
   [releases](https://github.com/livekit/livekit/releases). Check
   `livekit-server --version`; the Compose stack tests v1.14.1.
4. Make a key (a name) and a secret, and the configuration:

   ```shell
   sudo useradd --system --no-create-home --shell /usr/sbin/nologin livekit
   sudo install -d -m 0750 -o root -g livekit /etc/livekit
   sudo install -m 0644 /opt/townsquare/deploy/bare-metal/livekit.yaml /etc/livekit/livekit.yaml
   KEY=$(openssl rand -hex 8); SECRET=$(openssl rand -hex 32)
   echo "LIVEKIT_KEYS=$KEY: $SECRET" | sudo install -m 0640 -o root -g livekit /dev/stdin /etc/livekit/livekit.env
   echo "key: $KEY"; echo "secret: $SECRET"      # for the server's settings, next
   sudoedit /etc/livekit/livekit.yaml        # webhook.api_key = the key; the webhook URL = your site
   ```

5. Tell the game server about it, in `/etc/townsquare/townsquare.env`
   (all three or none):

   ```
   LIVEKIT_URL=wss://livekit.example.com
   LIVEKIT_API_KEY=<the key>
   LIVEKIT_API_SECRET=<the secret>
   ```

6. Let LiveKit use bigger UDP buffers (it warns below 5 MB), then start it:

   ```shell
   printf 'net.core.rmem_max = 5242880\nnet.core.wmem_max = 5242880\n' \
     | sudo tee /etc/sysctl.d/90-livekit.conf && sudo sysctl --system
   sudo install -m 0644 /opt/townsquare/deploy/bare-metal/livekit.service /etc/systemd/system/
   sudo systemctl daemon-reload
   sudo systemctl enable --now livekit
   sudo systemctl restart townsquare
   sudo -u townsquare bash -c 'set -a; . /etc/townsquare/townsquare.env; set +a; cd /opt/townsquare/server && node index.js --check-config'
   ```

The check's voice line asks LiveKit's API through Caddy at `LIVEKIT_URL` and
tries the key and secret. LiveKit posts room events to
`https://<site>/livekit/webhook` (the server verifies them with the key), and
the same Caddy site handles it: if that machine can't reach its own domain,
add `127.0.0.1 play.example.com` to `/etc/hosts`.

This setup leaves out TURN over TLS on port 443 that the Compose stack
offers for players on networks that only allow HTTPS. It needs a Caddy build
with the `layer4` plugin (the Compose stack uses `livekit/caddyl4`; see
`deploy/compose/caddy/voice-on.caddy` and `turn:` in `compose.yaml`).
Without it, players behind such networks may not connect; UDP and TCP on
7882 and 7881 work for nearly everyone else.

## Admin tool

Accounts have no email, so a forgotten password is reset by you
([operations](../../docs/operations.md)). The tool is `server/admin.js`; it
needs the database (and `AVATAR_DIR` to delete avatars), so give it the
service's environment:

```shell
sudo -u townsquare bash -c 'set -a; . /etc/townsquare/townsquare.env; set +a; cd /opt/townsquare/server && node admin.js list-accounts'
```

Likewise `node admin.js reset-password someone@example.com` and
`node admin.js whoami someone@example.com` (an account id, for
`SANDBOX_ACCOUNTS`).

## Backups

Everything that matters is in Postgres, plus the avatar folder (small;
optional, since a missing avatar falls back to a built-in one) and
`/etc/townsquare/townsquare.env` (your secrets). Nightly dumps with cron, in
`/etc/cron.d/townsquare-backup`:

```cron
15 4 * * * postgres install -d -m 0700 /var/backups/townsquare && pg_dump -Fc townsquare > /var/backups/townsquare/townsquare-$(date +\%F).dump && find /var/backups/townsquare -name '*.dump' -mtime +14 -delete
17 4 * * * root tar -C /var/lib/townsquare -cf /var/backups/townsquare/avatars-$(date +\%F).tar avatars 2>/dev/null; true
```

(`/var/backups` is root's, so make the folder once with
`sudo install -d -m 0700 -o postgres /var/backups/townsquare` instead if the
first line can't.) Copy the files off the machine: a backup on the same disk
is not a backup. To restore into an empty database (a fresh install, steps 3
and 5 done, server stopped):

```shell
sudo systemctl stop townsquare
sudo -u postgres pg_restore -d townsquare --clean --if-exists /var/backups/townsquare/townsquare-YYYY-MM-DD.dump
sudo tar -C /var/lib/townsquare -xf /var/backups/townsquare/avatars-YYYY-MM-DD.tar
sudo chown -R townsquare:townsquare /var/lib/townsquare/avatars
sudo systemctl start townsquare
```

Live games in progress are in Postgres too, so a restore brings back their
state as of the dump. Test a restore now and then.

## Upgrading

1. Read the release's notes (GitHub Releases, or `CHANGELOG.md`), especially
   any **Hosters:** line: those are changes you must act on (a renamed
   setting, a new service).
2. Take a dump (above).
3. Get the code and rebuild:

   ```shell
   cd /opt/townsquare
   sudo git fetch --tags
   sudo git checkout v2026.12.20-1200          # the new release tag
   sudo npm ci && sudo npm run build           # with the same VITE_SITE_URL
   cd server && sudo npm ci --omit=dev
   ```

4. Check, then restart: run `--check-config` (step 4) and
   `sudo systemctl restart townsquare`. The server applies pending database
   migrations when it starts. Live games survive the restart: the server
   writes sessions on shutdown and players reconnect on their own.

Building replaces `dist/` while the old server is running; the server reads
`index.html` once at start, so until the restart a visitor may get a page
whose files have changed. Do steps 3 and 4 together. If you also run
LiveKit, upgrade it separately (replace the binary and restart it).

**Rollback.** Migrations are forward-only (no down-migrations; the server
refuses to start if an applied migration was edited or is missing). Going
back to an older tag is safe only if the release you are leaving added no
migration (compare `server/migrations/`). Otherwise stop the server, restore
the dump you took before the upgrade, check out the old tag, rebuild and
start it; you lose whatever happened after the dump.

## Using another proxy

nginx, Apache, Traefik and the like work if they terminate TLS, send traffic
to `127.0.0.1:8001`, and pass WebSocket upgrades on `/v2` (nginx: `proxy_http_version 1.1;`
and `Upgrade`/`Connection` headers) with a long read timeout. Send
`X-Forwarded-For`, and keep `TRUST_PROXY` equal to the number of proxies in
front. Compression is the proxy's job. Everything else here is the same.

## Good to know

- **Logs:** `journalctl -u townsquare`, and `-u livekit`, `-u caddy`.
- **Firewall:** 80/tcp and 443/tcp, plus 7881/tcp and 7882/udp for voice.
  Nothing else. Postgres listens on localhost only by default, but the game
  server (8001) and LiveKit (7880) listen on every interface, so use a
  firewall that denies incoming traffic by default (`sudo ufw default deny
  incoming`, then allow the ports above and SSH) or Caddy's TLS and the
  server's `Origin` checks are bypassed by anyone who reaches those ports.
- **Character art** belongs to The Pandemonium Institute; check their
  community-content terms on a public instance
  ([licence and art](../../docs/self-hosting.md#licence-art-and-credits)).
- Day-to-day running, security and troubleshooting:
  [operations.md](../../docs/operations.md) (written for Compose, but the
  settings and behaviour are the same).
