# Self-hosting Town Square

Run your own copy of this town square for your club, Discord server or
storyteller group: live games, accounts and, if you want it, voice and
video. This page is the overview and the way in; day-to-day running (admin,
backups, upgrades, security, sizing, troubleshooting) is in
[operations.md](operations.md).

Everything here describes what exists today.

## Which tier?

| Tier | You get | Status | Start here |
| --- | --- | --- | --- |
| **A. One box, Docker Compose** (a VPS with 2 vCPU / 2 GB, or a home server) | Everything: app, live games, accounts, avatars on disk, voice and video | **Supported**; CI starts the stack on every pull request that touches it | [`deploy/compose/README.md`](../deploy/compose/README.md) |
| **B. PaaS** (Fly.io, Render, Railway, ...) with managed Postgres | Live games and accounts; voice only through LiveKit Cloud or a separate machine, because PaaS platforms cannot expose UDP well | Examples only, best effort | [PaaS (examples)](../deploy/paas/README.md): Fly.io and Render, and [LiveKit Cloud](../deploy/paas/livekit-cloud.md) for voice |
| **C. Full AWS** (CloudFront, ECS, RDS, LiveKit on EC2, power modes) | What production runs | "Here is ours, adapt at your own risk" | [`infra/README.md`](../infra/README.md), starting at its fork checklist |

Without Docker: [`deploy/bare-metal/`](../deploy/bare-metal/README.md) runs Node,
Postgres and Caddy directly with systemd units (best effort, not tested by CI).

Not supported: hosting only the static app (for example on GitHub Pages).
That can serve the offline grimoire but not live games, which need the
server on the same origin ([below](#the-same-origin-requirement)).

If you are unsure, choose A. Voice and video need a machine with a public IP
address and open UDP, so a home connection behind CGNAT (carrier-grade NAT)
generally cannot host them; see
[LiveKit networking](operations.md#livekit-networking).

## Architecture

One container, the game server, serves the built app, the accounts API and
the game's WebSockets on one port. A TLS proxy (Caddy in the Compose stack)
sits in front of it. Postgres holds everything that must survive a restart.

```mermaid
flowchart LR
  B[Browser] -->|HTTPS + WSS 443<br/>SITE_DOMAIN| P[TLS proxy<br/>Caddy]
  P -->|plain HTTP :8001| S[Game server<br/>app, /api, /v2, /avatars]
  S --> DB[(Postgres 17)]
  S --> V[(avatars volume)]
  B -.->|WSS 443<br/>LIVEKIT_DOMAIN| P
  P -.->|signalling| L[LiveKit<br/>optional]
  B -.->|media<br/>7881/tcp, 7882/udp| L
  L -.->|webhook<br/>/livekit/webhook| P
  S -.->|API calls| L
```

Solid lines are the core; dashed lines exist only with voice and video.

## The same-origin requirement

The page, the accounts API (`/api`) and the live-game WebSocket (`/v2`) must
be served from one origin (one scheme, host and port). The login cookie is
`Secure` and `__Host-` prefixed, so it only works over HTTPS and is never
shared across hosts, and the server checks the `Origin` of every WebSocket
upgrade against `ALLOWED_ORIGINS`. Putting the static app on one host
(GitHub Pages, say) and the server on another breaks sign-in. The reasoning
is in [ADR 0002, "Hosting"](adr/0002-accounts-and-identity.md).

The server can serve the app itself (`STATIC_DIR`, see
[`server/README.md`](../server/README.md#serving-the-app-static_dir)), which
is what the published image and the Compose stack do. Plain HTTP between
proxy and server (`TLS=off`) is for that proxy hop only; browsers must
always reach the site over HTTPS.

## Compose walkthrough

The full, current instructions are in
[`deploy/compose/README.md`](../deploy/compose/README.md); this is only the
shape of it.

1. A Linux machine with Docker and the Compose plugin, a domain whose DNS
   points at it, and ports 80/tcp and 443/tcp open.
2. `git clone https://github.com/mittonface/townsquare.git`, then
   `cd townsquare/deploy/compose`.
3. `cp .env.example .env` and set `SITE_DOMAIN` and `POSTGRES_PASSWORD`.
4. `docker compose up -d`. Caddy gets a Let's Encrypt certificate on first
   start; `docker compose ps` shows everything healthy after a minute.
5. Open `https://<SITE_DOMAIN>`, create an account (accounts are
   self-registered; there is no admin role) and host a game.
6. Optional voice and video: the `voice` profile, its DNS records and its
   ports, in the Compose README.

Before you invite people, read the
[security checklist](operations.md#security-checklist) and set up
[backups](operations.md#backups-and-restore).

## Configuration

The Compose `.env` file sets the few options most people need and turns them
into the server's environment variables; each is documented in
[`deploy/compose/.env.example`](../deploy/compose/.env.example). The full
list of server variables (`TLS`, `TRUST_PROXY`, `STATIC_DIR`,
`ALLOWED_ORIGINS`, `DATABASE_URL`, `LIVEKIT_*`, `AVATAR_DIR`, `AVATAR_BUCKET`,
`METRICS_TOKEN`, `SANDBOX_ACCOUNTS`, `SMTP_*`, `EMAIL_*`, `SES_REGION`,
`SITE_URL`, `LOG_LEVEL`,
rate limits, session timers) is the table in
[`server/README.md`](../server/README.md#configuration). The server logs its
effective configuration (never a secret) as its first line.

The server needs Node.js 22.18 or newer and Postgres 17; the image brings
its own Node. Build-time settings of the app (only when you build it
yourself) are `VITE_SITE_URL` (the public address in link-preview `og:`
tags; the Compose file sets it to `https://<SITE_DOMAIN>` with `--build`),
`VITE_SOURCE_URL` (where the "GitHub" source link points) and
`VITE_COMMUNITY_URL`. The published image is built with the defaults, so its
link previews name the upstream site; the app works the same.

### Feature toggles

Each of these is off until configured, and the app hides what is not
available:

| Feature | Switched on by | Without it |
| --- | --- | --- |
| Accounts and live games | `DATABASE_URL` (set for you in Compose) | The server starts and serves `/healthz`, but live games and `/api` answer 503; the offline grimoire still works |
| Voice and video | `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` (with the `voice` profile) in Compose | The app hides voice |
| Custom avatars | `AVATAR_DIR` (a volume in Compose and in the image), or `AVATAR_BUCKET` (an S3 or S3-compatible bucket) | Uploads answer `503 avatars_unavailable`; built-in avatars still work |
| Sandbox games with bots | `SANDBOX_ACCOUNTS`: account ids allowed to host them | Nobody can; `*` is refused in production |
| Prometheus metrics | `METRICS_TOKEN` | `/metrics` is off |
| Email: address verification and password-reset links | `SMTP_HOST` (or `EMAIL_TRANSPORT=ses`) and `EMAIL_FROM`, with `SITE_URL` (which Compose sets); see [below](#email) | No verification and no "Forgot password?" link; the operator resets passwords with [`admin.js reset-password`](operations.md#accounts-and-the-admin-tool) |

### Email

Off by default. With a way to send mail, the server:

- **asks people to confirm their address.** Registering emails a link that
  confirms it (it works for 48 hours). Until then the account works as
  before, and the landing page and account window show a small reminder
  with a button to send a new link. Accounts made before you switched email
  on start unconfirmed and confirm the same way.
- **resets forgotten passwords.** The sign-in form gets **Forgot
  password?**: the person types their email and, if it belongs to an
  account with a **confirmed** address, gets a link that sets a new
  password. It works once, for 30 minutes, and signs the account out
  everywhere. The answer is the same for confirmed, unconfirmed and unknown
  addresses, and requests are rate limited per client, per IPv6 /48 and per
  email; the server sends at most 100 emails an hour in all. The operator's
  `admin.js reset-password` keeps working.

It sends through one of two transports (both with
[nodemailer](https://nodemailer.com/)):

**SMTP** (any mail provider, or a transactional service such as Postmark,
Mailgun, Brevo or SES's SMTP interface). Chosen by setting `SMTP_HOST`:

| Variable | Meaning |
| --- | --- |
| `SMTP_HOST` | The SMTP server. Setting any `SMTP_*` switches email on, and the server refuses to start until the rest is right |
| `SMTP_PORT` | Default 587 (465 with `SMTP_TLS=tls`, 25 with `none`) |
| `SMTP_TLS` | `starttls` (default; required, never falls back to plain text), `tls` (implicit TLS, port 465) or `none` (a relay on this host or a private network only) |
| `SMTP_USER`, `SMTP_PASSWORD` | The login, both or neither (many services want an API key here, not your account password) |

**Amazon SES** through its API, with the
[default AWS credential chain](https://docs.aws.amazon.com/sdk-for-javascript/v3/developer-guide/setting-credentials-node.html)
(an ECS task role or EC2 instance profile, or `AWS_ACCESS_KEY_ID` and
`AWS_SECRET_ACCESS_KEY`), so no SMTP password. The credentials need
`ses:SendRawEmail`/`ses:SendEmail`, and `ses:GetAccount` and
`ses:GetEmailIdentity` for `--check-config`:

| Variable | Meaning |
| --- | --- |
| `EMAIL_TRANSPORT` | `ses` (`smtp` is the default when any `SMTP_*` is set) |
| `SES_REGION` | The region of your SES identity, e.g. `ca-central-1`; default `AWS_REGION` |

Either way:

| Variable | Meaning |
| --- | --- |
| `EMAIL_FROM` | The sender, `noreply@example.com` or `Town Square <noreply@example.com>`. Your provider must allow it: set up SPF and DKIM for its domain (with SES, verify the address or domain as an identity), or the mail lands in spam |
| `SITE_URL` | The app's https address, for the links (Compose: `https://<SITE_DOMAIN>`; set it there yourself if `HTTPS_PORT` isn't 443) |
| `SITE_NAME` | The name in the emails, default "Town Square" |

In Compose, put the SMTP settings in `.env` (see `.env.example`, or answer
`./setup.sh`'s question) and run `docker compose up -d`. Compose doesn't
pass AWS credentials, so SES there means adding them to the `server`
service yourself. Check the settings without sending anything:

```shell
docker compose exec server node index.js --check-config
```

Its "email" line says whether SMTP accepted the connection and login, or
whether SES lets the account send (out of the sandbox, which only mails
verified addresses) from a verified `EMAIL_FROM` identity. The design and
its security reasoning are in
[ADR 0002](adr/0002-accounts-and-identity.md#addendum-optional-email-verification-and-password-reset-331).

## One server instance only

Live sessions are held in the server's memory and written through to
Postgres, so there must be **exactly one** server process. Do not scale it
to two, in Compose or on a PaaS (some default to two instances for
availability; turn that off). There is no horizontal scaling. See "Storage"
in [`server/README.md`](../server/README.md#storage).

## Upgrading

Releases are cut when a release branch merges to `main`. Each has a GitHub
Release (its notes are the changelog section, including any "Hosters:"
steps) and the image
`ghcr.io/mittonface/townsquare:vYYYY.MM.DD-HHMM` (a datetime tag, for example
`v2026.12.19-2314`), also tagged `latest`, for amd64 and arm64.

To upgrade only when you choose, set `TOWNSQUARE_VERSION` to a release tag
in the Compose `.env`, change it when you want a new version, then
`docker compose pull && docker compose up -d`. Migrations run when the
server starts. Details, and what rollback means, are in
[operations.md](operations.md#upgrades-and-rollback).

## PaaS notes

Examples are best effort; the supported path is Compose. **PaaS
(examples)**: [`deploy/paas/`](../deploy/paas/README.md) has a `fly.toml`
for [Fly.io](../deploy/paas/fly/README.md), a `render.yaml` Blueprint for
[Render](../deploy/paas/render/README.md), and a note on
[LiveKit Cloud](../deploy/paas/livekit-cloud.md) for voice. If you run the
image (`ghcr.io/mittonface/townsquare`: port 8001, `TLS=off`,
`STATIC_DIR=/app/dist`, `NODE_ENV=production`) on a PaaS:

- Run exactly one instance.
- Provide a managed Postgres and set `DATABASE_URL`.
- Set `TRUST_PROXY` to the number of proxies in front (`1` is typical) and
  `ALLOWED_ORIGINS` to your public address (required in production).
- Mount a volume at `/data/avatars` if you want avatars to survive deploys.
- Voice needs LiveKit Cloud or a separate machine with open UDP.
- Or keep avatars in an S3 or S3-compatible bucket (AWS S3, Cloudflare R2,
  MinIO, ...) instead of a volume: `AVATAR_BUCKET`, `AVATAR_S3_ENDPOINT`
  and credentials (see the configuration table). The server serves them
  from the bucket.

## Licence, art and credits

- **Licence.** The code is GPL-3.0 ([`LICENSE`](../LICENSE)). If you run a
  modified version for others, you must offer them its source: point the
  app's "GitHub" source link at your fork (`VITE_SOURCE_URL` at build time,
  or the default in `src/utils/links.ts`), and keep the licence and
  notices.
- **Trademark.** Blood on the Clocktower is a trademark of Steven Medway and
  The Pandemonium Institute. This project is unofficial and not affiliated
  with them. Keep the footer notice that says so, and the "community
  created content" badge.
- **Character art.** The build downloads character icons from two
  repositories pinned in [`assets.lock.json`](../assets.lock.json): the
  official art from `ThePandemoniumInstitute/botc-release` and an
  unofficial set from `tomozbot/botc-icons`. **The official art belongs to
  The Pandemonium Institute.** If you run a public instance, check their
  community-content terms. Players can switch to the unofficial art set in
  the app's settings. If you do not want to ship the official set at all,
  change `assets.lock.json` and the build in your fork.
- **Background art** is used with its artist's permission (see the README's
  acknowledgements); ask them before reusing it in your own branding.
- **Credits.** Keep the README's credits: the original tool is
  [bra1n/townsquare](https://github.com/bra1n/townsquare) by Steffen
  Baumgart, and the fork this one came from is
  [nicholas-eden/townsquare](https://github.com/nicholas-eden/townsquare).

## Keeping a fork in sync

Add this repository as a remote
(`git remote add upstream https://github.com/mittonface/townsquare.git`) and
merge or rebase `upstream/main` (the released code) when you want updates.
Files you are likely to have changed in a fork: the source link and site
address (above), the credits, and `infra/` settings if you use AWS. Pull
requests here add a fragment under `changes/` instead of editing
`CHANGELOG.md` ([`changes/README.md`](../changes/README.md)); do the same in
your fork to avoid merge conflicts. Running the published image unmodified
needs none of this.

## More

- [Without Docker](../deploy/bare-metal/README.md): Node, Postgres and Caddy
  with systemd units (best effort).
- [Operations](operations.md): admin tool, backups, upgrades, security,
  sizing, LiveKit, monitoring, troubleshooting.
- [`infra/README.md`](../infra/README.md): the AWS setup, with a fork
  checklist at the top.
- [`server/README.md`](../server/README.md): the server in depth.
