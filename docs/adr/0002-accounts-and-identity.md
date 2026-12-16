# ADR 0002: Player accounts, identity and the Postgres datastore

- **Status:** Proposed (2026-12-16)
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
  GS -- "verify / reset mail" --> SES[AWS SES]
```

### 1. Data model

One database, plain SQL. Ids are UUIDs (`gen_random_uuid()`), which fit the engine's 64-character
`validId`. `citext` is not needed: we store a normalised email.

| Table | Columns (main ones) | Written when |
| --- | --- | --- |
| `accounts` | `id` uuid PK, `email` (as typed, for sending), `email_normalized` **unique**, `email_verified_at`, `password_hash` (argon2id PHC string), `display_name`, `notebook_key` (wrapped, §6), `notebook_salt`, `created_at`, `updated_at` | Register; profile, email or password change |
| `auth_sessions` | `token_hash` bytea PK (SHA-256 of the cookie token), `account_id` FK `ON DELETE CASCADE`, `created_at`, `last_seen_at`, `expires_at`, `user_agent` (truncated) | Login; `last_seen_at` at most once an hour; deleted on logout, password change (other sessions) and expiry |
| `email_tokens` | `token_hash` PK, `account_id` FK cascade, `purpose` (`verify` / `reset`), `expires_at`, `used_at` | Registration, resend, reset request (only if §3 is accepted) |
| `login_throttle` | `key` text PK (`email:<normalized>` or `ip:<addr>`), `failures`, `locked_until`, `updated_at` | Every failed login; cleared on success; swept daily |
| `live_sessions` | `id` uuid PK, `name` text **unique** (the `/v2/<name>` path), `state` jsonb (engine `GameState`), `version` int, `expires_at` (null while anyone is connected), `updated_at` | Replaces `SessionStore`: upserted after each change, deleted on expiry |
| `games` | `id` uuid PK, `live_session_id`, `game_number`, `started_at`, `ended_at`, `winner` (`good`/`evil`), `edition_id`, `script_name`, `script` jsonb (custom definitions only), unique (`live_session_id`, `game_number`) | Once, at `endGame` (below) |
| `game_participants` | `game_id` FK, `account_id` FK **`ON DELETE SET NULL`**, `name` (display name at the end), `kind`, `seat_id`, `seat_index`, `character`, `told_character`, `alignment` (resolved good/evil), `is_dead`, `result` (`win`/`loss`/null for storytellers and spectators) | At `endGame` |
| `game_votes` | `game_id`, `ordinal`, `day`, `nominator` / `nominee` (participant refs), `kind` (execution/exile), `count`, `majority`, `secret`, `at` | At `endGame`, from the grimoire's vote history |
| `game_ballots` | `game_id`, `vote_ordinal`, `participant`, `votes` (1 or 2) | At `endGame` |
| `schema_migrations` | `version`, `applied_at` | By the migration runner |

**Live state.** The hub keeps sessions in memory exactly as now. `PostgresSessionStore`
implements today's `get`/`set`/`delete` with
`INSERT … ON CONFLICT (name) DO UPDATE … WHERE live_sessions.version < EXCLUDED.version`, so a late
write never overwrites a newer state. Writes stay serialised per session (`session.saving`); at
20 players a write per command is a few KB and well within a small instance. An hourly sweep
deletes rows past `expires_at`. JSONB, not columns: the engine state is versioned by the engine,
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
| Rate limits | Login: per IP 10/min (burst 20); per email 5 failures, then a lock of 1 min doubling to at most 15 min. **No permanent lockout** (it would let anyone lock a victim out). Register and reset requests: per IP 5/hour. One task means counters could live in memory, but `login_throttle` survives deploys and works with more tasks. |
| No account oracle | Login answers "Incorrect email or password" either way, and for an unknown email **still verifies against a dummy hash** with the same parameters, so timing matches. Throttling is keyed by the **normalised email, whether or not an account exists**, and a lock returns the same 429 for both. |
| Registration oracle | Registering an existing email can't say "already registered" without revealing the account. With email verification (§3) registration always says "check your inbox" and the existing owner gets a "you already have an account" email. Without it, registration necessarily reveals existence; we accept that and rely on the IP limit. |
| Password change | Needs the current password; revokes every other auth session; re-wraps the notebook key (§6). |

### 3. Email verification and reset (question for the user)

**Recommendation: verify emails and support password reset by email**, sending through
**AWS SES** from a domain we control (SPF/DKIM set up, SES out of the sandbox).

- Without reset, a forgotten password loses the account and its history for good, and the only
  fix is someone editing the database by hand.
- Without verification, anyone can register someone else's address, which then can't be used by
  its owner, and the registration oracle in §2 stays open.
- Unverified accounts **can play** (no friction at the table); verification only gates
  password reset and is shown as a reminder. Tokens: 32 random bytes, stored hashed, single use,
  24 h for verification, 30 min for reset. A reset revokes every auth session.

If "simple username/password" means no email at all, drop `email_tokens`, SES and phase 8; the
email is still the unique login.

### 4. How the browser authenticates

**HTTP API** on the game server, JSON only:

| Endpoint | Notes |
| --- | --- |
| `POST /api/register` | `{ email, password, displayName }` → sets the cookie (or "check your inbox", §2) |
| `POST /api/login` / `POST /api/logout` | Login sets the cookie; logout deletes the auth session |
| `GET /api/me` | `{ id, email, emailVerified, displayName, notebook: { wrappedKey, salt } }`; 401 when logged out |
| `PATCH /api/me` | `{ displayName }`; also renames the member in every live session (§5) |
| `POST /api/me/password` | `{ currentPassword, newPassword, notebookKey }` |
| `GET /api/me/export` | §7 |
| `DELETE /api/me` | `{ password }`; §7 |
| `POST /api/verify-email`, `POST /api/password-reset`, `POST /api/password-reset/confirm` | Only with §3 |

**Recommended: an httpOnly session cookie, with the app and API on the same origin.**

- Cookie: `__Host-ts_session=<256-bit random token>; Secure; HttpOnly; SameSite=Strict; Path=/`,
  30-day sliding expiry. The database stores only its SHA-256, so a database leak doesn't leak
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
**Recommended: one hostname behind CloudFront**: the default behaviour serves the built app from
**S3**, and `/api/*` and `/v2/*` go to the game server's **ALB** (CloudFront forwards WebSockets).
Same origin means no CORS, and the `VITE_WS_URL` becomes a relative path. The fallback is
`app.<domain>` (CloudFront/S3) plus `api.<domain>` (ALB): same-site, so `SameSite` cookies still
work, at the cost of CORS with credentials. Serving the app from the Node task was rejected: it
couples UI deploys to server restarts, which drop every socket.

### 5. Engine impact

| Change | Detail |
| --- | --- |
| `MemberId` = account id | The server passes the authenticated account id to `addMember`. Ids are UUIDs; nothing else in the engine changes. |
| Names come from the account | On join the server uses the account's display name. On `PATCH /api/me` it applies a `system` rename in every **live** session where the account is a member (an in-memory index of account → sessions). A stored session that isn't loaded is corrected on the next join. |
| `setMemberName` | Becomes **`system`-only**: the host's way to apply a display name change. |
| `setMyName`, `allowSelfNaming` | **Removed.** Renaming happens in account settings (reachable in-game), so it's always allowed, as #67 asks. `Seat.label` stays for seats nobody has claimed. *Question 2 asks whether storytellers should keep an in-game override.* |
| `endGame { winner }` | New, storyteller-only, in the `endgame` slice. Stores `public.result = { winner }` (public: everyone learns who won), emits `gameEnded { gameNumber }`. Only once per game; `resetGame` clears the result and increments a new `state.gameNumber`. It doesn't reveal the grimoire; `revealGrimoire` stays separate. |
| `VoteRecord` member ids | Add `nominatorMember`, `nomineeMember` and `voterMembers` (who occupied the seats when the nomination ended), so history links votes to accounts even if seats are reassigned later, and `day` (the phase number). |
| `removeMember { member }` | New, `system`-only: vacates their seat, deletes their `told`, notebook and requests. Used by account deletion (§7). |

Every change follows the engine's "adding a command" checklist (validator, matrix row, arbitraries,
tests, invariants), and the protocol version is bumped for the new `join`.

### 6. Player notebooks with passwords

ADR 0001 says the server can't read notebooks. **Today live notebooks are sent in plaintext**:
the `{ encrypted }` form exists in the engine but no client uses it yet. Accounts give it a key:

- At registration the browser generates a random 256-bit **notebook master key**, and wraps it
  (AES-KW or AES-GCM) with a key derived **in the browser** by argon2id (WASM, e.g. `hash-wasm`;
  m = 32 MiB, t = 3 to suit phones) from the password and a per-account `notebook_salt`. The server
  stores only the wrapped key and the salt.
- At login the browser gets them from `/api/me`, unwraps the master key, and keeps it as a
  non-extractable `CryptoKey` in IndexedDB until logout. Each live session's notebook uses
  AES-GCM with a key from HKDF(master key, `live_sessions.id`).
- **Password change:** the browser re-wraps the same master key; old notebooks stay readable.
- **Password reset:** the old password is gone, so the browser makes a **new master key**. Notebooks
  of games in progress become unreadable and start empty. Notebooks only live as long as their
  session (24 h once empty), so the loss is at most one game's notes. *Question 3.*
- **Honest limit:** the server receives the password at login, so a deliberately malicious server
  could derive the key. The guarantee becomes: the server never stores or logs anything that
  decrypts a notebook, so a database leak, a backup or a server bug can't expose one. That fits
  a trust-based game. (A Bitwarden-style split, where the server sees only a password-derived
  hash, closes this gap but moves password rules and hashing into the browser; rejected as too
  complex for game notes.)

### 7. Export and deletion

**Export** (`GET /api/me/export`, a JSON download): the account (email, display name, created,
verified), active auth sessions (created, last seen, user agent), and every game the account
took part in, with its own participation, the other participants' names **as recorded**, and
the votes it cast or was involved in. It excludes the password hash, the wrapped notebook key
and live-session state.

**Deletion** (`DELETE /api/me`, password required), in one transaction:

| Data | Effect |
| --- | --- |
| `accounts`, `auth_sessions`, `email_tokens`, throttle rows | **Deleted** (cascade) |
| Their `game_participants` rows | **Anonymised:** `account_id` becomes null (`ON DELETE SET NULL`), `name` becomes "Deleted player". Characters, results and votes stay, so other players' histories still add up. |
| Live sessions they are in | The server closes their sockets and applies `removeMember`. Their seat stays, empty, for the storytellers to reassign or remove, as with a promotion. If they were the last storyteller, ADR 0001's grace-period rule applies. |
| Backups | RDS automated backups keep the data until they expire (7 days); the privacy note says so. |

The email can be registered again immediately. History is otherwise kept until the account is
deleted; auth sessions, email tokens and throttle rows are swept when they expire.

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
| 3 | **Engine:** `endGame`, `gameNumber`, `VoteRecord` member ids, `removeMember`, system-only `setMemberName`, remove `setMyName`/`allowSelfNaming`, result helper | — (with 1–2) | The engine checklist: validate, matrix, leak and fuzz tests; result-resolution table tests |
| 4 | **Authenticated `/v2` and the app:** cookie on upgrade, new `join`, live renames, login/register UI, delete the `__s_` identity | 2, 3 | Server protocol tests with a test helper that creates accounts and cookies; Playwright multiplayer e2e with seeded accounts, one per browser context |
| 5 | **History:** write on `gameEnded` | 1, 3 | Integration: play a scripted game through the hub, end it, assert rows; retry is a no-op |
| 6 | **Export and deletion** | 2, 5 | Export snapshot test; deletion anonymises history, removes the member from a live game, frees the email |
| 7 | **Notebook encryption** | 4 | Browser unit tests (wrap, unwrap, re-wrap, reset gives a new key); a server-side test that stored notebooks are only `{ encrypted }` |
| 8 | **Email** (if accepted): SES sender behind an interface, verification, reset | 2 | A fake sender in tests captures tokens; expiry and single use |
| 9 | **Hosting:** RDS Postgres (small Graviton instance, encrypted, automated backups), CloudFront + S3 + ALB under one hostname, secrets in Secrets Manager, CSP | 4 | A staging deploy; the e2e suite run against it |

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
- Notebook privacy becomes "the server never stores a key", not "the server never could".
- A password reset loses the notes of games in progress.

## Open questions for the user

1. **Email verification and password reset by email?** This needs SES and a sending domain.
   *Recommendation: yes, both; unverified accounts can still play.*
2. **Can storytellers still rename players in-game** (an override of the display name), or do we
   remove `setMemberName`, `setMyName` and the `allowSelfNaming` setting entirely?
   *Recommendation: remove them; names always come from the account.*
3. **Is losing in-progress notebook notes on a password reset acceptable?**
   *Recommendation: yes; notebooks only last one session.*
4. **Which domain do we host on?** The app must move off GitHub Pages so the login cookie works.
   *Recommendation: one hostname (e.g. clocktower.live) with CloudFront serving the app and
   routing `/api` and `/v2` to the server.*
5. **Must display names be unique?**
   *Recommendation: no; they're display names, max 40 characters, and the login is the email.*

## References

- [RFC 9106: Argon2](https://www.rfc-editor.org/rfc/rfc9106) (recommended parameters, §4)
- [OWASP Password Storage Cheat Sheet](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html)
- [NIST SP 800-63B: memorized secrets](https://pages.nist.gov/800-63-4/sp800-63b.html)
- [OWASP Authentication Cheat Sheet: error messages and account lockout](https://cheatsheetseries.owasp.org/cheatsheets/Authentication_Cheat_Sheet.html)
- [MDN: `__Host-` cookie prefix and `SameSite`](https://developer.mozilla.org/en-US/docs/Web/HTTP/Cookies)
- [Public Suffix List (`github.io`)](https://publicsuffix.org/list/)
