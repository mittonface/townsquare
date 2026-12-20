# Town Square on Render (example)

**Example only, best effort**: not tested by CI. The supported path is
[Docker Compose](../../compose/README.md); read
[the PaaS overview](../README.md) for what every PaaS deploy needs.

[`render.yaml`](render.yaml) is a [Render Blueprint](https://render.com/docs/infrastructure-as-code):
**one web service** running the published image, with a persistent disk
for uploaded avatars, and a **Render Postgres** (17) whose connection string
becomes `DATABASE_URL`. Render terminates TLS at
`https://<service>.onrender.com` and forwards plain HTTP to port 8001. Voice
is optional, through [LiveKit Cloud](../livekit-cloud.md).

## Steps

1. **Put the Blueprint in a repository of yours.** Render reads
   `render.yaml` from the root of a Git repository you connect. Copy this
   file to the root of a repository (a fork of this one, or a new
   repository holding just this file). Change `region` (both of them, the
   same one) and the plans if you like; pin a version by changing the image
   `url` to a release tag (e.g.
   `ghcr.io/mittonface/townsquare:v2026.12.19-2314`).

2. **Create it.** In the Render dashboard: **New > Blueprint**, pick the
   repository. Render lists the service and the database and asks for the
   `sync: false` values:

   - `ALLOWED_ORIGINS`: the address the site will have,
     `https://<service>.onrender.com` (Render shows the service's address
     once it exists: if you don't know it yet, enter a placeholder, then
     fix it under the service's **Environment** and redeploy). Add any
     custom domain, comma-separated.
   - `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`: all three for
     voice ([livekit-cloud.md](../livekit-cloud.md)), or all three empty.
   - `METRICS_TOKEN`: a long random string (`openssl rand -hex 32`) for
     `/metrics`, or empty.

   Render asks for these only when the Blueprint is first created; change
   them later under the service's **Environment**.

3. **Check it.** When the deploy is live, open the service's **Shell** tab
   and run

   ```shell
   node /app/server/index.js --check-config
   ```

   It checks the settings, the database, LiveKit (with voice) and that the
   avatar directory is writable, and says how to fix each problem. Then
   open the site, create an account and host a game.

## Why the Blueprint looks like this

- **One instance** (`numInstances: 1`, no autoscaling). Live sessions are in
  the server's memory; a service with a disk can't scale anyway.
- **A paid instance type.** Free web services sleep when idle (dropping
  every game's sockets) and can't have a disk. `0.5c-512mb` is enough for a
  few concurrent games.
- **`PORT=8001`** so Render routes to the port the image listens on.
  **`TRUST_PROXY=1`** counts Render's proxy, so per-IP limits on sign-in
  and registration see each player.
- **Health check**: `GET /healthz` (200, or 503 while shutting down).
- **The database** is reachable only on Render's private network
  (`ipAllowList: []`); `DATABASE_URL` is its internal connection string.
  `postgresMajorVersion` is 17, what CI tests (it can't be changed later).
  Check what backups your Render Postgres plan includes, and see
  [backups](../../../docs/operations.md#backups-and-restore).
- **Avatars** are on the disk at `/data/avatars` (the image's
  `AVATAR_DIR`). The image runs as the `node` user; if `--check-config`
  says the directory isn't writable (a disk mounted for root only), remove
  the `disk` from the service and set `AVATAR_DIR` to an empty value:
  uploads are then off and the built-in avatars still work. Or keep them
  in an S3 or S3-compatible bucket instead (`AVATAR_BUCKET`, see
  [the PaaS notes](../README.md)).
- **Deploys** with a disk stop the old instance before starting the new
  one: a short outage, during which clients reconnect by themselves. The
  server writes every live session on shutdown.

## Running it

- **Logs**: the service's **Logs** tab. The first line is the server's
  configuration (never a secret), followed by any warnings.
- **Admin tool** (password resets, account ids): in the **Shell** tab,
  `node /app/server/admin.js list-accounts`; the commands are in the
  [operations guide](../../../docs/operations.md#accounts-and-the-admin-tool).
- **Upgrades**: with `latest`, **Manual Deploy > Deploy latest reference**
  pulls the newest release; with a pinned tag, change it in `render.yaml`
  (Render syncs the Blueprint) or in the service's settings. Migrations run
  on start.
- **A custom domain**: the service's **Settings > Custom Domains**, then add
  `https://play.example.com` to `ALLOWED_ORIGINS`.
