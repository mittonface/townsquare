# Tests

| Command                 | What it runs                                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------------ |
| `npm test`              | Vitest: unit (`tests/unit`), data integrity (`tests/data`) and WebSocket server integration (`tests/server`) |
| `npm run test:coverage` | The same, with coverage                                                                                      |
| `npm run test:e2e`      | Playwright multiplayer tests (`tests/e2e`); starts the ws server and the app itself. Needs Postgres (below)  |
| `npm run test:smoke`    | Post-deploy smoke tests against `SMOKE_BASE_URL` (`tests/smoke`, see its README); starts no servers |
| `npm run fetch-assets`  | Downloads the character icons. Needed for e2e and the icon tests, which skip without them                    |

## Postgres tests

The session store contract (`tests/server/sessionStore.test.js`, run against
both stores), the restart test (`tests/server/v2/restart.test.js`), the
migration runner, the schema tests and the accounts API and operator tool
(`tests/server/accounts/`) need a Postgres server. They skip, with
the reason in the test name, unless `TEST_DATABASE_URL` is set:

```shell
docker compose up -d db
TEST_DATABASE_URL=postgres://townsquare:townsquare@localhost:55432/postgres npm test
```

The URL names a maintenance database; the tests create their own next to it.
`tests/server/db/globalSetup.js` migrates a template database once per run,
and `createTestDatabase()` in `tests/server/db/helpers.js` gives each test
file a copy (`CREATE DATABASE … TEMPLATE`), so files run in parallel without
sharing rows. Everything is dropped at the end of the run. CI runs them
against a `postgres:17` service container and sets `REQUIRE_TEST_DATABASE`,
which turns a missing `TEST_DATABASE_URL` into an error instead of a skip.

## End-to-end tests and accounts

Live games need accounts, so the e2e game server runs with a database:
`docker compose up -d db` (the `townsquare` database), or set
`E2E_DATABASE_URL`. Each browser context registers its own account through
the real API (`createAccount` in `tests/e2e/helpers.js`), from a random
`X-Forwarded-For` (the e2e server sets `TRUST_PROXY=1`) so runs don't hit
the per-IP registration limit. One scenario registers through the sign-in
form instead. The app reaches the server through `vite preview`'s proxy,
on one origin as in production.

## Voice end-to-end test

`tests/e2e/voice.spec.js` needs a LiveKit server and is skipped without
`E2E_LIVEKIT_URL`. CI runs the LiveKit release binary in `--dev` mode
(`.github/workflows/test.yml`). Locally:

```shell
docker run --rm -p 7880:7880 -p 7881:7881 -p 7882:7882/udp \
  livekit/livekit-server:v1.14.1 --dev --bind 0.0.0.0 --node-ip 127.0.0.1
E2E_LIVEKIT_URL=ws://127.0.0.1:7880 npx playwright test voice
```

`E2E_LIVEKIT_API_KEY` and `E2E_LIVEKIT_API_SECRET` default to the dev
server's `devkey` and `secret`. Each page's microphone is a Web Audio tone,
because Chromium's fake capture device hangs for audio in headless macOS.

## Known bugs

Bugs that are tracked but not yet fixed are written as tests of the **correct**
behaviour, marked as expected to fail, with the issue number in the name:

```js
it.fails("survives corrupt players JSON [known bug #13]", () => { ... });
```

The suite stays green. When a fix lands, the test starts passing, Vitest reports
it as a failure, and the PR summary comment lists it under "Known bug possibly
fixed". Change `it.fails` to `it` and drop the tag.

## Helpers

- `tests/helpers/game.ts`: `mountWithGame()` and `testClient()` for components and the local game client.
- `tests/helpers/localClient.ts`: `LocalGameClient`, the in-memory engine host behind `mountWithGame()` (it was the app's offline grimoire).
- `tests/helpers/fakeServerSocket.ts`: a fake socket for the remote game client.
- `tests/server/helpers.js`: starts the real server on a free port and provides ws clients.
- `tests/e2e/helpers.js`: storyteller and player page helpers.
