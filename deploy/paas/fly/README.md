# Town Square on Fly.io (example)

**Example only, best effort**: not tested by CI. The supported path is
[Docker Compose](../../compose/README.md); read
[the PaaS overview](../README.md) for what every PaaS deploy needs.

This runs the published image on **one Fly Machine** that stays on, with a
Fly volume for uploaded avatars and Fly Managed Postgres (or any Postgres
your app can reach). Fly's proxy terminates TLS at `https://<app>.fly.dev`
and forwards plain HTTP to port 8001. Voice is optional, through
[LiveKit Cloud](../livekit-cloud.md).

## Steps

You need [`flyctl`](https://fly.io/docs/flyctl/install/) and a Fly account
(`fly auth login`). Work in a directory of your own with a copy of
[`fly.toml`](fly.toml) (or in this one, in a clone of the repository).

1. **Create the app without deploying it**, from the example config:

   ```shell
   fly launch --no-deploy --copy-config --no-db --name <app> --region <region>
   ```

   `--no-db` because the database is the next step (or let `fly launch`
   offer Managed Postgres and skip step 2 if it attaches it). Check that
   `fly.toml` now has your app name and region.

2. **Postgres.** Fly Managed Postgres, Postgres 17 (what CI tests), in the
   app's region:

   ```shell
   fly mpg create --name <app>-db --region <region> --pg-major-version 17
   fly mpg attach <cluster id> --app <app> --hide-connection-string
   ```

   `attach` sets the app's `DATABASE_URL` secret to the cluster's private
   connection string. The cheapest plan (Developer at the time of writing)
   is plenty for a few games; `fly mpg plans` lists them. Any other Postgres
   works too: `fly secrets set DATABASE_URL=postgres://... --stage`.

3. **Settings.** In `fly.toml`, set `ALLOWED_ORIGINS` to
   `https://<app>.fly.dev` (and any custom domain, comma-separated). Pin a
   version by changing `image` to a release tag (e.g.
   `ghcr.io/mittonface/townsquare:v2026.12.19-2314`). Secrets go in Fly's
   secret store, never in `fly.toml`:

   ```shell
   fly secrets set --stage METRICS_TOKEN=$(openssl rand -hex 32)   # optional
   ```

   Voice: the three `LIVEKIT_*` secrets in [livekit-cloud.md](../livekit-cloud.md).

4. **The avatars volume** (1 GB is plenty; it must be in the app's region):

   ```shell
   fly volumes create townsquare_avatars --region <region> --size 1
   ```

5. **Deploy and check:**

   ```shell
   fly deploy
   fly status                 # one Machine, started, checks passing
   fly ssh console --user node -C "node /app/server/index.js --check-config"
   ```

   `--check-config` checks the settings, the database, LiveKit (with voice)
   and that the avatar directory is writable, and says how to fix each
   problem (as `node`, the server's user: `fly ssh console` is root by
   default, and root can write anywhere). Then open `https://<app>.fly.dev`, create an account and host a
   game.

## Why the config looks like this

- **One Machine, always on.** Live sessions are in the server's memory, so
  there must be exactly one server, and stopping it drops every game's
  sockets. `fly.toml` turns auto-stop off and keeps one Machine running; a
  volume also pins the app to one Machine (`fly launch` would otherwise
  plan two for availability). Never `fly scale count 2`. If you ever see
  two Machines in `fly status`, destroy the extra one.
- **TLS and proxies.** `force_https` redirects plain HTTP; the image's
  `TLS=off` serves plain HTTP to Fly's proxy, and `TRUST_PROXY=1` counts that
  proxy so per-IP limits see each player. Browsers must reach the site
  over HTTPS (the login cookie is `Secure`).
- **Health check**: `GET /healthz` on port 8001 (200, or 503 while shutting
  down).
- **Concurrency.** Each player holds a WebSocket; the limits are raised from
  Fly's defaults, which are for spreading load over several Machines.
- **Deploys** stop the old Machine and start the new one (a volume can't be
  attached to two), so there are a few seconds of downtime. The server
  writes every live session on `SIGTERM` (`kill_timeout = 30` gives it
  time), and clients reconnect by themselves.
- **Avatars** are on the volume at `/data/avatars` (the image's
  `AVATAR_DIR`). Fly gives the mount to the image's user (`node`); if
  `--check-config` says the directory isn't writable, fix it once with
  `fly ssh console -C "chown node:node /data/avatars"`. Fly snapshots
  volumes daily (5 days by default); a volume lives on one host, so for
  anything you can't lose, rely on the database backups, not the volume.
- **Size.** `shared-cpu-1x` with 512 MB is enough for a few concurrent
  games ([sizing](../../../docs/operations.md#sizing-and-cost)).

## Running it

- **Logs**: `fly logs`. The first line is the server's configuration
  (never a secret), followed by any warnings.
- **Admin tool** (password resets, account ids):
  `fly ssh console --user node -C "node /app/server/admin.js list-accounts"`; the commands
  are in the [operations guide](../../../docs/operations.md#accounts-and-the-admin-tool).
- **Upgrades**: change the image tag in `fly.toml` and `fly deploy`
  (migrations run on start). With `latest`, `fly deploy` pulls the newest
  release.
- **Backups**: Managed Postgres has its own (`fly mpg backup`); see also
  [backups](../../../docs/operations.md#backups-and-restore).
- **A custom domain**: `fly certs add play.example.com`, point DNS as it
  says, and add `https://play.example.com` to `ALLOWED_ORIGINS`.
