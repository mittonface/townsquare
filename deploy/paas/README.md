# PaaS examples (Fly.io, Render)

**Examples only, best effort.** The supported way to self-host is the Docker
Compose stack in [`deploy/compose/`](../compose/README.md), which CI tests.
These files are not deployed or tested by CI; they were written against the
platforms' documentation and validated offline (`fly config validate`, and
Render's Blueprint schema), so expect to adjust them. Fixes are welcome.

| Platform | Files |
| --- | --- |
| [Fly.io](https://fly.io/) | [`fly/fly.toml`](fly/fly.toml), [`fly/README.md`](fly/README.md) |
| [Render](https://render.com/) | [`render/render.yaml`](render/render.yaml) (a Blueprint), [`render/README.md`](render/README.md) |
| Voice on either | [`livekit-cloud.md`](livekit-cloud.md) |

What you get: the app, live games and accounts on one HTTPS address. Voice
and video need a LiveKit server that browsers reach over UDP, which these
platforms can't host well; use [LiveKit Cloud](livekit-cloud.md) or LiveKit
on a separate machine (the Compose stack's `voice` profile on a small VPS,
for example).

## What every PaaS deploy needs

Both examples run the published image,
`ghcr.io/mittonface/townsquare:<tag>` (`latest`, or a release tag such as
`v2026.12.19-2314` from the
[GitHub Releases](https://github.com/mittonface/townsquare/releases); amd64
and arm64). It is built from [`deploy/Dockerfile`](../Dockerfile) and
already sets `NODE_ENV=production`, `PORT=8001`, `TLS=off` (plain HTTP:
the platform terminates TLS), `STATIC_DIR=/app/dist` (the server serves the
app itself) and `AVATAR_DIR=/data/avatars`.

- **Exactly one instance.** Live sessions are held in the server's memory
  (and written through to Postgres), so two instances would split a game
  between them. Turn off autoscaling, and don't let the platform stop the
  instance when idle.
- **Postgres** (17 is what CI tests), its connection string in
  `DATABASE_URL`. Without it the server starts but has no accounts, so no
  live games. Migrations run when the server starts.
- **`ALLOWED_ORIGINS`**: the site's public address, e.g.
  `https://townsquare-example.fly.dev`, plus any custom domain
  (comma-separated). The server refuses to start without it.
- **`TRUST_PROXY=1`**: the platform's proxy is in front; without it every
  player shares one per-IP limit on sign-in and registration. If a
  platform puts more than one proxy in front, raise it to that number (too
  high lets clients pick their own address).
- **Avatars need persistent storage**: a volume (Fly) or disk (Render)
  mounted at `/data/avatars`. Without one, uploads are lost on every
  deploy; with no `AVATAR_DIR` at all, uploads answer
  `503 avatars_unavailable` and the built-in avatars still work. Or keep
  them in an S3 or S3-compatible bucket (R2, MinIO, ...) instead of a
  volume: set `AVATAR_BUCKET`, `AVATAR_S3_ENDPOINT` (unless it's AWS S3)
  and the credentials, see
  [Configuration](../../server/README.md#configuration); the server serves
  them from the bucket.
- **Secrets in the platform's secret store**, never in `fly.toml` or
  `render.yaml`: `DATABASE_URL` (Render fills it in for you),
  `LIVEKIT_API_SECRET`, `METRICS_TOKEN`.
- **Check it**: `node index.js --check-config` inside the running container
  checks every setting, the database, LiveKit and the avatar directory, and
  says how to fix each problem (each platform's README says how to run it;
  releases after `v2026.12.19-2314` have it).
- **Behaviour you might notice**: a deploy or restart briefly drops every
  WebSocket; the app reconnects by itself and the game state is in
  Postgres. A volume or disk means the old instance stops before the new
  one starts (no zero-downtime deploys).

Everything else (the admin tool for password resets, backups, upgrades,
security) is in the [operations guide](../../docs/operations.md); the full
list of server settings is in
[`server/README.md`](../../server/README.md#configuration).

Railway and similar platforms work the same way in principle (one service
from the image, a managed Postgres, a volume at `/data/avatars`, the
settings above), but there is no example for them here.
