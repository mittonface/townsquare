# Smoke tests

A quick check that a deployment works. They run against a stack that is
already up and start no servers.

```shell
SMOKE_BASE_URL=https://play.ottawaplaysbotc.com npm run test:smoke
```

Or from GitHub: Actions > Smoke test > Run workflow (manual only, never on
pull requests). Needs `npx playwright install chromium` once.

## What they check

- the API answers through the CDN (`/api/me` signed out is a JSON 401);
- `GET /healthz`: checked when it reaches the server. CloudFront sends only
  `/api/*` and `/v2/*` to the ALB, so on the real site `/healthz` is the app's
  SPA fallback (HTML) and the test just notes that;
- `/metrics` is not readable without the token (no Prometheus text, with no
  token or a wrong one);
- the security headers of `infra/site/cdn.tf` on `/` and `/api/me`: HSTS, CSP
  directives, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`,
  `Permissions-Policy`, `Cross-Origin-Opener-Policy`;
- the served CSP's `script-src` contains the SHA-256 of every inline script in
  the served page, if any (Terraform computes the hashes when applied, so
  editing an inline script needs `terraform apply` as well as a deploy);
- the page loads in a browser with no CSP violations (console messages and
  `securitypolicyviolation` events) and requests no analytics (Google
  Analytics, Tag Manager, DoubleClick);
- two fresh accounts are registered (`smoke+<random>@example.invalid`): one
  hosts a live game from the menu, the other joins by the share link, both
  show as connected; a WebSocket upgrade with a **foreign `Origin`** (and a
  valid session cookie) is refused, while the app's own Origin connects;
- both accounts are deleted at the end, and must then be signed out.

## Against localhost

The checks for headers that only CloudFront adds (the security headers and the
CSP hash check) are **skipped** when `SMOKE_BASE_URL` is `localhost`,
`127.0.0.1` or `[::1]`; everything else runs. A production-like local stack:

```shell
docker compose up -d db
DATABASE_URL=postgres://townsquare:townsquare@localhost:55432/townsquare \
  NODE_ENV=development PORT=8001 node server/index.js &
npx vite build && GAME_SERVER_URL=http://localhost:8001 npx vite preview --port 4173 &
SMOKE_BASE_URL=http://localhost:4173 npm run test:smoke
```

`SMOKE_EXPECT_CLOUDFRONT=1` runs the header checks anyway, for trying them
against something that adds the headers.

## Against the Docker Compose stack

CI runs this suite against the self-hosting stack (`deploy/compose/`,
`.github/workflows/compose.yml`): `SMOKE_BASE_URL=https://localhost:8443`,
with Caddy's own certificate authority. `SMOKE_IGNORE_HTTPS_ERRORS=1` lets
the browser accept its certificate, `NODE_EXTRA_CA_CERTS` (Caddy's
`root.crt`) makes Node trust it for the WebSocket checks, and
`SMOKE_EXPECT_CLOUDFRONT=1` checks the security headers, which the server
sends itself there (`STATIC_DIR`).

## Limits

Registration is limited per IP (5 an hour, refilling one every 12 minutes), so
a run uses 2 and you can run it about twice in a row. There are no retries, as
each would register again. If a run is interrupted before its cleanup, delete
`smoke+*@example.invalid` accounts with `node server/admin.js delete-account`.
