# Tests

| Command                 | What it runs                                                                                                 |
| ----------------------- | ------------------------------------------------------------------------------------------------------------ |
| `npm test`              | Vitest: unit (`tests/unit`), data integrity (`tests/data`) and WebSocket server integration (`tests/server`) |
| `npm run test:coverage` | The same, with coverage                                                                                      |
| `npm run test:e2e`      | Playwright multiplayer tests (`tests/e2e`); starts the ws server and the app itself                          |
| `npm run fetch-assets`  | Downloads the character icons. Needed for e2e and the icon tests, which skip without them                    |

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
- `tests/helpers/fakeServerSocket.ts`: a fake socket for the remote game client.
- `tests/server/helpers.js`: starts the real server on a free port and provides ws clients.
- `tests/e2e/helpers.js`: storyteller and player page helpers.
