# ADR 0002: Player accounts, identity and the Postgres datastore

- **Status:** Accepted (2026-12-16)
- **Date:** 2026-12-16
- **Supersedes in part:** [ADR 0001](0001-server-responsibilities-and-voice.md) section 4
  (identity as a per-browser secret, the "move to another device" link, the DynamoDB/Redis store)
  and the identity row of section 5.
- **Related:** #67 (accounts epic), #60, #38, #66

## Context

Live games are server-authoritative (ADR 0001, #60 steps 1–3). Today a member's identity is a
random secret kept in the browser: the member id is `"__s_" + base64url(SHA-256(pepper + secret))`
(`src/game/identity.ts`, `server/identity.js`). Identity is per browser, so another device is
another person. Nothing is kept once a session expires, and sessions live only in memory
(`server/sessions.js`), so a deploy loses every game.

#67 decided the product direction:

| Decision (fixed) | |
| --- | --- |
| Authentication | Username/password, with the login being an **email address** |
| Guests | **None.** Players, spectators and storytellers all need an account |
| Display names | Separate from the login, **changeable at any time, even mid-game** |
| Tracking | Record games, characters, alignment, wins/losses, who you played with and votes. **Nothing is shown in the UI yet** |
| Privacy | Account **deletion and export** are supported |
| Storage | **One small Postgres database** for accounts, history and the durable live-game state |

Nobody uses the live server yet, so nothing has to be migrated.

## Decision

The game server gains an HTTP API for accounts and authenticates the `/v2` WebSocket with the
same login. **A member id is an account id.** Postgres replaces the planned DynamoDB/Redis store
and also holds history. The offline grimoire stays account-free.

```mermaid
flowchart LR
  B[Browser<br/>app + engine] -- "HTTPS /api/* (cookie)" --> GS
  B -- "WSS /v2/&lt;session&gt; (cookie on upgrade)" --> GS
  subgraph "Game server (ECS)"
    GS[HTTP API + /v2 hub<br/>engine host]
  end
  GS -- "accounts, auth sessions,<br/>live state, history" --> PG[(RDS Postgres)]
```

### 1. Data model

One database, plain SQL. Ids are UUIDs (`gen_random_uuid()`), which fit the engine's 64-character
`validId`. `citext` is not needed: we store a normalised email.

| Table | Columns (main ones) | Written when |
| --- | --- | --- |
| `accounts` | `id` uuid PK, `email` (as typed), `email_normalized` **unique**, `password_hash` (argon2id PHC string), `display_name`, `created_at`, `updated_at` | Register; profile or password change |
| `auth_sessions` | `token_hash` bytea PK (SHA-256 of the cookie token), `account_id` FK `ON DELETE CASCADE`, `created_at`, `last_seen_at`, `expires_at`, `user_agent` (truncated) | Login; `last_seen_at` at most once an hour; deleted on logout, password change (other sessions), operator reset and expiry |
| `login_throttle` | `key` text PK (`email:<normalized>` or `ip:<addr>`), `failures`, `locked_until`, `updated_at` | Every failed login; cleared on success; swept daily |
| `live_sessions` | `id` uuid PK, `name` text **unique** (the `/v2/<name>` path), `state` jsonb (engine `GameState`), `version` int, `empty_since` (null while anyone is connected; `expires_at` until #145), `updated_at` | Replaces `SessionStore`: upserted after each change, deleted when the session closes (its name kept in `ended_sessions` for 7 days) |
| `games` | `id` uuid PK, `live_session_id`, `game_number`, `started_at`, `ended_at`, `winner` (`good`/`evil`), `edition_id`, `script_name`, `script` jsonb (custom definitions only), unique (`live_session_id`, `game_number`) | Once, at `endGame` (below) |
| `game_participants` | `game_id` FK, `account_id` FK **`ON DELETE SET NULL`**, `name` (display name at the end), `kind`, `seat_id`, `seat_index`, `character`, `told_character`, `alignment` (resolved good/evil), `is_dead`, `result` (`win`/`loss`/null for storytellers and spectators) | At `endGame` |
| `game_votes` | `game_id`, `ordinal`, `day`, `nominator` / `nominee` (participant refs), `kind` (execution/exile), `count`, `majority`, `secret`, `at` | At `endGame`, from the grimoire's vote history |
| `game_ballots` | `game_id`, `vote_ordinal`, `participant`, `votes` (1 or 2) | At `endGame` |
| `schema_migrations` | `version`, `applied_at` | By the migration runner |

**Live state.** The hub keeps sessions in memory exactly as now. `PostgresSessionStore`
implements today's `get`/`set`/`delete` with
`INSERT … ON CONFLICT (name) DO UPDATE … WHERE live_sessions.version < EXCLUDED.version`, so a late
write never overwrites a newer state. Writes stay serialised per session (`session.saving`); at
20 players a write per command is a few KB and well within a small instance. The server's
sweep closes sessions empty for longer than `SESSION_TTL` (#145; an hourly sweep deleted rows
past `expires_at` before). JSONB, not columns: the engine state is versioned by the engine,
and the server only ever loads it whole.

**History is written once, at the end of a game.** A new engine command
`endGame { winner: "good" | "evil" }` (§5) emits a `gameEnded` effect. The server then builds
the history rows **from its full `GameState`** in one transaction: participants from members
and seats, characters from the grimoire, what each player was told from `told`, votes from
`grimoire.voteHistory`. `(live_session_id, game_number)` is unique, so a retried write is a
no-op. A game abandoned without `endGame` leaves no history. That's acceptable: stats would be
wrong without a result anyway.

**Alignment and result.** A grimoire alignment of 0 ("default") is resolved from the character's
team (Townsfolk and Outsiders good, Minions and Demons evil; Travellers must be set). `result` is
`win` if that alignment equals `winner`. A pure engine helper does this so it's unit-tested.

**Migrations:** numbered plain `.sql` files in `server/migrations/`, applied by a ~50-line runner
using `pg` (node-postgres) at server start inside `pg_advisory_lock`, each in a transaction,
recorded in `schema_migrations`. Forward-only; no ORM, no migration framework. If we outgrow it,
`node-pg-migrate` reads the same files.

### 2. Password security

| Topic | Decision |
| --- | --- |
| Hash | **argon2id** via the `argon2` npm package (prebuilt binaries). **m = 64 MiB, t = 3, p = 1**, 16-byte salt, 32-byte tag (RFC 9106's second recommended setting with one lane). Tune `t` so a hash takes about 250–500 ms on the Fargate task; the PHC string records the parameters, so a login with outdated parameters rehashes. |
| Memory | At most **4 concurrent hashes** per task (a semaphore); excess logins wait. That bounds memory at 256 MiB and makes the endpoint a poor amplifier for DoS. |
| Email | Trim, Unicode NFC, **lowercase the whole address**, check `x@y.z` shape and ≤ 254 characters. `email_normalized` is unique. No provider-specific rules (Gmail dots, `+tags`). |
| Password rules | NIST SP 800-63B style: **8–128 characters**, any Unicode (NFC-normalised), **no composition rules**, refused if it is in a bundled list of the 10k most common passwords or equals the email. |
| Rate limits | Login: per IP 10/min (burst 20); per **email and client network** 5 failures, then a lock of 1 min doubling to at most 15 min; per email from all networks 30 attempts, then 30/hour. **No permanent lockout**, and no lock an attacker can sustain: a lock on the email alone, refreshed by one wrong guess from anywhere, kept the owner out indefinitely (security review). So the escalating lock only locks the guessing network, the per-email cap still bounds total guesses (about 750 a day), and a **known device** (a `ts_device` cookie from an earlier login to that account) skips that cap. Trade-off: while an attacker keeps the cap full, the owner can still log in from a browser they used before, but not from a new one. Signed-in password checks (password change, deletion) are limited per account (10, then 10/hour) and per IP, never by the email's limits. Register: per IP 10/hour (a deploy smoke test registers 2 a run), per IPv6 /48 20/hour, and at most 300/hour from all clients; "email taken" answers are capped at 100/hour from all clients (429 past it). Every IPv6 limit also applies per /48, so a routed /48 isn't 65,536 clients. One task means counters could live in memory, but `login_throttle` survives deploys and works with more tasks. |
| No account oracle | Login answers "Incorrect email or password" either way, and for an unknown email **still verifies against a dummy hash** with the same parameters, so timing matches. Throttling is keyed by the **normalised email, whether or not an account exists**, and a lock returns the same 429 for both. |
| Registration oracle | Registering an existing email necessarily reveals that the account exists (no email to send a quiet notice to); we accept that and rely on the IP, /48 and global limits. |
| Password change | Needs the current password; revokes every other auth session. |

### 3. No email, and the operator reset

**Decision: no email sending, verification or reset, for now.** There is no SES and no sending
domain. The email is still the unique, normalised login; it is never mailed.

- A forgotten password **can't be recovered by email.**
- An **operator command-line tool** on the server sets a new password and revokes that account's
  auth sessions: `node server/admin.js reset-password <email>` (reads `DATABASE_URL`, prompts for
  or prints a new password). It runs on the task or against the database by someone with access.
- Email features (verification, reset, notices) can be added later; the schema needs only a
  verified flag and a tokens table then.

#### Addendum: optional email verification and password reset (#331)

*Added 2026-12-21.* Self-hosters asked for emailed resets (#318, question 9). A server
**may** send email when its operator configures a transport; production runs without one
for now (sending through SES from the task role is a later, separate change). Off by
default: with no email settings nothing changes (no verification, no "Forgot password?",
the email endpoints answer 404, and the operator tool is the only reset).

| Topic | Decision |
| --- | --- |
| Transports | One small abstraction (`server/accounts/mailer.js`, on nodemailer, MIT-0) over two: **SMTP** (`SMTP_HOST`, `SMTP_PORT`, `SMTP_TLS`: `starttls` default and required, `tls`, or `none` for a local relay; `SMTP_USER`/`SMTP_PASSWORD`, both or neither), chosen by any `SMTP_*`; and **Amazon SES** (`EMAIL_TRANSPORT=ses`, `SES_REGION` or `AWS_REGION`) through `@aws-sdk/client-sesv2` with the default AWS credential chain, so a task role needs no secret. Both need `EMAIL_FROM` and `SITE_URL` (the app's https address, for links), with an optional `SITE_NAME`. A partial set stops the server at start, never a silent "off" |
| Checking | `--check-config` sends nothing: SMTP connects, starts TLS and logs in; SES reads `GetAccount` (sending enabled, out of the sandbox, which only mails verified addresses) and `GetEmailIdentity` (`EMAIL_FROM`'s address or domain verified) |
| Verification | `accounts.email_verified_at`, null for unverified. Every account starts unverified, including accounts made before email was switched on. Registering mails a link automatically; the app shows unverified accounts a small, dismissible reminder with a button to send another (3 an hour per account). **Unverified accounts can do everything verified ones can**; the one difference is below. `GET /api/me` and the export say whether, and when, the address was verified. The link works without a sign-in (it may be opened elsewhere) |
| Reset only to verified addresses | A reset link proves control of a mailbox only if that mailbox is the owner's. An unverified address may be a typo or someone else's, so it never gets reset links: those accounts still go through the operator |
| Endpoints | `GET /api/email` (`{ enabled }`, for the app), `POST /api/password-reset { email }`, `POST /api/password-reset/confirm { token, password }`, `POST /api/me/verify-email`, `POST /api/verify-email/confirm { token }`. Same CSRF rules as every other endpoint (exact `Origin`, JSON `Content-Type`) |
| No account oracle | A reset request gets the same `202` body for every well-formed email: verified, unverified or unknown. The answer is sent **before** the account is looked up; the lookup, the token and the send all happen after the response has gone, so the timing doesn't depend on the account either. Mail goes only to a verified account's address. Request limits are keyed by the normalised email whether or not an account has it, so a 429 says nothing. (Registration still reveals a taken email, as in section 2) |
| Tokens | 32 random bytes (base64url), stored only as SHA-256 in `email_tokens` with the purpose (`reset` or `verify`) and the normalised address they were mailed to. One per purpose per account (a new one replaces the old), `ON DELETE CASCADE`. Single use (deleted in the same transaction that acts on it, so of two concurrent uses one wins). A token only works while the account still has that address: email can't be changed today, but a later change would leave old links dead and the new address unverified. **Reset: 30 minutes**, deleted by any password change. **Verify: 48 hours.** Swept hourly |
| Links | `<SITE_URL>/#reset=<token>` and `#verify=<token>`. The token is in the fragment, which browsers send neither to the server (so no access log holds it) nor in a `Referer`. The app takes it and removes it from the address bar and history at once; a verification link is confirmed immediately, with a toast |
| Confirming a reset | Applies the section 2 password rules (an invalid password keeps the token usable). Then one transaction does exactly the operator reset (`applyPasswordReset`, shared with `admin.js`): new hash, **every** auth session deleted with `NOTIFY sessions_revoked` (sockets close, 4002), known devices forgotten, login limits cleared. Nobody is signed in; the person signs in with the new password, as on a new device |
| Rate limits | Reset requests: per client 5 then 5/hour, per IPv6 /48 10 then 10/hour, per normalised email from every client 3 then 3/hour. Resends: 3 then 3/hour per account. Links used: per client 10 then 10/hour, per /48 20 then 20/hour, for each kind (a reset costs an argon2 hash; tokens can't be guessed). Every email of every kind: 100/hour from the whole server, its sending volume; past it, registering still works but sends no link. Stored in `login_throttle`, like the others |
| Email | Plain text and simple HTML, with the site name escaped. A reset email says the link works once, for 30 minutes, signs the account out everywhere, and can be ignored. A verification email says how long its link works and why to confirm |

**Trade-offs.** Whoever controls a player's verified mailbox can take over the account. That
is the usual bargain of emailed resets, and why turning it on is the operator's choice.
Anyone can make a verified account receive up to 3 reset emails an hour, or fill an email's
request limit so its owner must wait (they can still ask the operator). A player who never
verifies gets no emailed reset; the app's reminder and the operator cover that. A failed
send is logged and not retried; the person asks again. With several server tasks, each
counts its sends in the shared throttle table, so the limits still hold.

### 4. How the browser authenticates

**HTTP API** on the game server, JSON only:

| Endpoint | Notes |
| --- | --- |
| `POST /api/register` | `{ email, password, displayName }` → sets the cookie |
| `POST /api/login` / `POST /api/logout` | Login sets the cookie; logout deletes the auth session |
| `GET /api/me` | `{ id, email, displayName }`; 401 when logged out |
| `PATCH /api/me` | `{ displayName }`; also renames the member in every live session (§5) |
| `POST /api/me/password` | `{ currentPassword, newPassword }` |
| `GET /api/me/export` | §7 |
| `DELETE /api/me` | `{ password }`; §7 |

**Recommended: an httpOnly session cookie, with the app and API on the same origin.**

- Cookie: `__Host-ts_session=<256-bit random token>; Secure; HttpOnly; SameSite=Strict; Path=/`,
  30-day sliding expiry, and at most 90 days from login however often it is used. The database stores only its SHA-256, so a database leak doesn't leak
  sessions. `Strict` is fine because every authenticated request comes from the app's own page,
  never a cross-site navigation.
- **WebSocket:** the browser sends the cookie with the `/v2` upgrade. The server authenticates
  **during the upgrade** (401 before the socket opens) and keeps the strict `Origin` check:
  cookies are ambient, so the `Origin` check is what stops cross-site WebSocket hijacking.
  `join` becomes `{ t: "join", as }`: no `id`, `secret` or `name`. Logout, password change and
  account deletion close that auth session's sockets.
- **CSRF:** `SameSite=Strict`, plus an exact `Origin` match on every non-GET request and
  `Content-Type: application/json` required (a cross-site form can't send it without a CORS
  preflight, which we never grant).
- **XSS:** httpOnly means injected script can't steal the session, though it can still act as
  the user while the page is open. We add a CSP (`script-src 'self'`, no inline script) with the
  frontend move. A token in `localStorage` was rejected: any XSS could steal a 30-day credential.
- **Alternative considered:** a short-lived (60 s, single-use) ticket from
  `POST /api/ws-ticket`, sent in `join`. It's only needed if the app and API are cross-site, and
  the HTTP API would still need a cookie or a stored bearer token. We keep it as a fallback, not
  the plan.

**Hosting.** GitHub Pages can't share a site with the API: `github.io` is on the public suffix
list, so cookies to our API would be third-party, and blocked by Safari and Firefox by default.
**Decision: one hostname (`play.ottawaplaysbotc.com`) behind CloudFront**: the default behaviour serves the built app from
**S3**, and `/api/*` and `/v2/*` go to the game server's **ALB** (CloudFront forwards WebSockets).
Same origin means no CORS, and the `VITE_WS_URL` becomes a relative path. The fallback is
`app.ottawaplaysbotc.com` (CloudFront/S3) plus `api.ottawaplaysbotc.com` (ALB): same-site, so `SameSite` cookies still
work, at the cost of CORS with credentials. Serving the app from the Node task was rejected: it
couples UI deploys to server restarts, which drop every socket.

### 5. Engine impact

| Change | Detail |
| --- | --- |
| `MemberId` = account id | The server passes the authenticated account id to `addMember`. Ids are UUIDs; nothing else in the engine changes. |
| Names come from the account | On join the server uses the account's display name (non-unique, max 40 characters). On `PATCH /api/me` it applies a `system` rename in every **live** session where the account is a member (an in-memory index of account → sessions). A stored session that isn't loaded is corrected on the next join. |
| `setMemberName` | Becomes **`system`-only**: the host's way to apply a display name change. Neither players nor storytellers can call it. |
| `setMyName`, `allowSelfNaming` | **Removed.** Renaming happens in account settings (reachable in-game), so it's always allowed, as #67 asks. `Seat.label` stays for seats nobody has claimed. Storytellers can't rename players. |
| `endGame { winner }` | New, storyteller-only, in the `endgame` slice. Stores `public.result = { winner }` (public: everyone learns who won), emits `gameEnded { gameNumber }`. Only once per game; `resetGame` clears the result and increments a new `state.gameNumber`. It doesn't reveal the grimoire; `revealGrimoire` stays separate. |
| `VoteRecord` member ids | Add `nominatorMember`, `nomineeMember` and `voterMembers` (who occupied the seats when the nomination ended), so history links votes to accounts even if seats are reassigned later, and `day` (the phase number). |
| `removeMember { member }` | New, `system`-only: vacates their seat, deletes their `told`, notebook and requests. Used by account deletion (§7). |
| Notebooks | The unused `{ encrypted }` notebook variant is **removed**; notebooks are plain (§6). |

Every change follows the engine's "adding a command" checklist (validator, matrix row, arbitraries,
tests, invariants), and the protocol version is bumped for the new `join`.

### 6. Player notebooks

**Notebooks are stored plainly and protected by access control, not encryption.** `view()` sends
a notebook only to its owner: not to storytellers, not to other players. Encryption would only
protect notes from the server operator, at the cost of browser key handling and losing notes on
a password reset. This **supersedes ADR 0001**'s claim that the server can't read notebooks.
Notebooks live as long as their session (10 minutes once empty, since #145). The engine's unused `{ encrypted }`
variant is removed, and the leak tests keep asserting that no one but the owner receives it.

### 7. Export and deletion

**Export** (`GET /api/me/export`, a JSON download): the account (email, display name, created),
active auth sessions (created, last seen, user agent), and every game the account
took part in, with its own participation, the other participants' names **as recorded**, and
the votes it cast or was involved in. It excludes the password hash and live-session state.

**Deletion** (`DELETE /api/me`, password required), in one transaction:

| Data | Effect |
| --- | --- |
| `accounts`, `auth_sessions`, throttle rows | **Deleted** (cascade) |
| Their `game_participants` rows | **Anonymised:** `account_id` becomes null (`ON DELETE SET NULL`), `name` becomes "Deleted player". Characters, results and votes stay, so other players' histories still add up. |
| Live sessions they are in | The server closes their sockets and applies `removeMember`. Their seat stays, empty, for the storytellers to reassign or remove, as with a promotion. If they were the last storyteller, ADR 0001's grace-period rule applies. |
| Backups | RDS automated backups keep the data until they expire (7 days); the privacy note says so. |

The email can be registered again immediately. History is otherwise kept until the account is
deleted; auth sessions and throttle rows are swept when they expire.

### 8. Local mode

**The offline grimoire works with no account and never calls `/api`.** It never touches the
server, and an in-person storyteller shouldn't need to sign up to use the grimoire. Only hosting
or joining a live game asks you to log in, then returns you to the page you were on.

### 9. Removing the interim identity

No users, so **no migration**: delete `server/identity.js`, `src/game/identity.ts` and its tests,
the `member` field of `join` and the `auth_failed`/4002 member-secret path (4002 becomes "not
logged in"). The app removes the old `playerId`/`playerSecret` keys from `localStorage` on load.
ADR 0001's "move to another device" link is dropped: logging in on the other device *is* the move.

## Implementation phases

Each phase is one or a few PRs with its own tests. Phases on the same line can run in parallel.

| # | Phase | Depends on | Tested by |
| --- | --- | --- | --- |
| 1 | **Postgres foundation:** `docker-compose.yml` (Postgres 17), `DATABASE_URL`, migration runner, `PostgresSessionStore` behind the existing `SessionStore` interface | — | Store contract tests run against both the memory and Postgres stores; restart test: a session survives `close()` and a new server |
| 2 | **Accounts API:** register, login, logout, me, display name, password change; argon2id, throttling, cookies, `Origin` checks | 1 | HTTP integration tests on real Postgres: enumeration (same body, status and dummy-hash call for unknown emails), lockout and unlock with an injected clock, CSRF refusals, cookie attributes |
| 3 | **Engine:** `endGame`, `gameNumber`, `VoteRecord` member ids, `removeMember`, system-only `setMemberName`, remove `setMyName`/`allowSelfNaming` and the `{ encrypted }` notebook variant, result helper | — (with 1–2) | The engine checklist: validate, matrix, leak and fuzz tests; result-resolution table tests |
| 4 | **Authenticated `/v2` and the app:** cookie on upgrade, new `join`, live renames, login/register UI, delete the `__s_` identity | 2, 3 | Server protocol tests with a test helper that creates accounts and cookies; Playwright multiplayer e2e with seeded accounts, one per browser context |
| 5 | **History:** write on `gameEnded` | 1, 3 | Integration: play a scripted game through the hub, end it, assert rows; retry is a no-op |
| 6 | **Export and deletion** | 2, 5 | Export snapshot test; deletion anonymises history, removes the member from a live game, frees the email |
| 7 | **Operator tool:** `server/admin.js reset-password <email>` | 2 | Integration: the password changes and that account's sessions are revoked |
| 8 | **Hosting** ([`infra/`](../../infra/README.md)): RDS Postgres (small Graviton instance, encrypted, automated backups), CloudFront + S3 + ALB under `play.ottawaplaysbotc.com`, secrets in Secrets Manager, CSP, deploys from `main` through GitHub OIDC | 4 | A staging deploy; the e2e suite run against it |

**Test strategy.** CI runs a `postgres:17` **service container**; locally `docker compose up db`.
The runner migrates a template database once; each test file gets a fresh database cloned with
`CREATE DATABASE … TEMPLATE`, so files run in parallel without sharing rows. Engine tests stay pure
and need no database. The in-memory `SessionStore` stays for unit tests of the hub.

## Consequences

**Positive**
- One identity across devices; refreshes, device switches and deploys keep your seat.
- One datastore for accounts, history and live state, with transactions across them and a
  standard local and CI setup.
- History and stats can be built later from data we are already recording.

**Negative / costs**
- Everyone needs an account before playing live, which adds friction for one-off players.
- We now hold personal data (emails, play history): deletion, export and a privacy note are
  required, and the database becomes something to back up, patch and pay for.
- The frontend must move off GitHub Pages to a domain we control.
- Notebooks are readable by the server operator; they are protected by `view()`, not encryption.
- A forgotten password needs the operator to reset it (unless the server is set up to send
  email, section 3 addendum).

## Decisions

Answers from the user (2026-12-16):

1. **Email:** neither verification nor reset, for now. No SES; the operator tool (§3) resets
   passwords. Emails stay unique and normalised.
2. **Renaming:** names come from accounts. `setMyName`, player- or storyteller-facing
   `setMemberName` and `allowSelfNaming` are removed; a display-name change reaches live games
   through a system-only command.
3. **Notebooks:** no encryption; access control by `view()` is enough (§6).
4. **Domain:** one hostname, `play.ottawaplaysbotc.com` (not `clocktower.live`), on AWS in
   `ca-central-1`. DNS stays at its current provider, not Route 53, so the records are added by
   hand (`infra/README.md`).
5. **Display names** are not unique (max 40 characters); the login is the email.

## References

- [RFC 9106: Argon2](https://www.rfc-editor.org/rfc/rfc9106) (recommended parameters, §4)
- [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- [NIST SP 800-63B: memorized secrets](https://pages.nist.gov/800-63-4/sp800-63b.html)
- [OWASP Authentication Cheat Sheet: error messages and account lockout](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)
- [MDN: `__Host-` cookie prefix and `SameSite`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Cookies)
- [Public Suffix List (`github.io`)](https://publicsuffix.org/list/)
