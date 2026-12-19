# Self-hosting with Docker Compose

The supported way to run your own Town Square: one machine with Docker,
running

- **Postgres 17** (accounts, live games, history; a Docker volume),
- the **game server**, which also serves the app (one container:
  `ghcr.io/mittonface/townsquare`, or built from this checkout),
- **Caddy** in front, with automatic HTTPS from Let's Encrypt,
- and, optionally, **LiveKit** for voice and video (the `voice` profile).

CI starts this stack on every pull request that touches it, the server or
the image (`.github/workflows/compose.yml`). A fuller guide is planned in
#327; this page is the quick start.

## You need

- A Linux machine (amd64 or arm64; 2 vCPU and 2 GB of memory are plenty for
  a few games) with [Docker Engine](https://docs.docker.com/engine/install/)
  and the Compose plugin.
- A domain name whose DNS record points at the machine, and ports **80/tcp**
  and **443/tcp** open to the internet (Let's Encrypt checks port 80, players
  use 443).

## Quick start

```shell
git clone https://github.com/mittonface/townsquare.git
cd townsquare/deploy/compose
cp .env.example .env
# edit .env: SITE_DOMAIN, and POSTGRES_PASSWORD (openssl rand -hex 24)
docker compose up -d
docker compose ps        # all healthy after a minute or so
```

Open `https://<SITE_DOMAIN>`, create an account and host a game. Every
setting is explained in [`.env.example`](.env.example).

To build the image from your checkout instead of pulling the published one
(a fork, or before the first release): `docker compose up -d --build`. The
build fetches the character icons from GitHub.

Live games need accounts, and there is no email: a forgotten password is
reset with the admin tool (`server/admin.js`):

```shell
docker compose exec server node admin.js reset-password someone@example.com
```

## Voice and video

LiveKit needs a **public IP address** on the machine (not behind a NAT
without port forwarding), two more DNS records, and a few more ports.

1. Point `livekit.<domain>` and `turn.<domain>` at the machine.
2. Open **7881/tcp** and **7882/udp** (WebRTC media) in the firewall, besides
   80/tcp and 443/tcp. Keep 7880/tcp and 5349/tcp closed to the internet.
3. In `.env`, uncomment the voice section: `COMPOSE_PROFILES=voice`,
   `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVEKIT_DOMAIN`, `TURN_DOMAIN`.
4. Let LiveKit use bigger UDP buffers (it warns below 5 MB):

   ```shell
   printf 'net.core.rmem_max = 5242880\nnet.core.wmem_max = 5242880\n' \
     | sudo tee /etc/sysctl.d/90-livekit.conf && sudo sysctl --system
   ```

5. `docker compose up -d`.

How it is wired (the same layout as production, `infra/site/livekit.tf`):

```
browser --HTTPS 443----------> SITE_DOMAIN ----+
browser --WSS 443------------> LIVEKIT_DOMAIN -+-> Caddy --> server:8001
browser --TURN/TLS 443-------> TURN_DOMAIN ----+      \--> LiveKit 7880 (signalling)
                                                       \--> LiveKit 5349 (TURN, PROXY header)
browser --UDP 7882 / TCP 7881 (media) --> LiveKit (host network)
LiveKit --POST /livekit/webhook--> Caddy --> server
```

LiveKit runs on the host's network, as LiveKit recommends: WebRTC puts the
machine's public address in its ICE candidates (found with STUN; set
`LIVEKIT_NODE_IP` if it finds the wrong one). Caddy reaches it through
`host.docker.internal`. If the host has a firewall that filters traffic from
containers to the host (ufw does), allow the stack's network to reach those
two ports:

```shell
sudo ufw allow from 172.29.53.0/24 to any port 7880,5349 proto tcp
```

(`172.29.53.0/24` is `DOCKER_SUBNET`.)

## Backups

Everything that matters is in Postgres, plus uploaded avatars in the
`avatars` volume. A nightly dump with cron (`crontab -e` as a user in the
`docker` group, run from this folder):

```cron
15 4 * * * cd /path/to/townsquare/deploy/compose && docker compose exec -T postgres pg_dump -U townsquare -Fc townsquare > backups/townsquare-$(date +\%F).dump && find backups -name '*.dump' -mtime +14 -delete
```

(`mkdir backups` first, and copy the dumps off the machine.) To restore into
an empty stack:

```shell
docker compose up -d postgres
docker compose exec -T postgres pg_restore -U townsquare -d townsquare --clean --if-exists < backups/townsquare-YYYY-MM-DD.dump
docker compose up -d
```

## Upgrading

```shell
docker compose pull && docker compose up -d
```

The server migrates the database when it starts. Pin a release with
`TOWNSQUARE_VERSION` in `.env` to upgrade only when you choose, and read
that release's notes first. Live games survive a restart: players
reconnect on their own.

## Good to know

- **One server only.** Live sessions are held in the server's memory, so the
  stack runs exactly one `server`; don't scale it.
- **Character art.** The app shows The Pandemonium Institute's official
  character art, which belongs to them. If you run a public instance, check
  their community-content terms. Players can switch to an unofficial art set
  in the app's settings.
- **Link previews.** The published image's page names the upstream site in
  its link-preview (`og:`) tags. `--build` uses `https://<SITE_DOMAIN>`.
- **Changing the database password.** `POSTGRES_PASSWORD` is only applied
  when the database volume is first created. To change it later, change it
  in Postgres too: `docker compose exec postgres psql -U townsquare -c
  "ALTER USER townsquare PASSWORD '<new>'"`, then edit `.env` and
  `docker compose up -d`.
- **Logs.** `docker compose logs -f server` (one JSON line per event; the
  first is the server's configuration, never a secret).
- **Testing on a laptop.** `SITE_DOMAIN=localhost`,
  `CADDY_GLOBAL_OPTIONS=local_certs` (Caddy's own certificate authority
  instead of Let's Encrypt) and, if 80/443 are taken, `HTTP_PORT` and
  `HTTPS_PORT`. This is what CI does.
