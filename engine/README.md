# Game engine

A pure TypeScript module that owns the game state. The same code runs in the browser (offline
grimoire) and, later, on the server (live games). See [ADR 0001](../docs/adr/0001-server-responsibilities-and-voice.md)
and the [engine design](../docs/design/game-engine.md); progress is tracked in #60.

```ts
import { apply, createGame, view } from "./engine/index.ts";

const result = apply(state, { kind: "member", id: "st" }, { type: "setPhase", time: "night" });
if (result.ok) state = result.state; // plus result.effects for the host to perform
const myView = view(state, "p1"); // only what p1 may see
```

## Files

| File | What it holds |
| --- | --- |
| `types.ts` | State, partitions, views, the `Command` union and `Effect`s |
| `state.ts` | `createGame()` and small read-only queries |
| `permissions.ts` | Who may issue each command: **the only place permissions are decided** |
| `apply.ts` | One handler per command. Works on a cloned draft; a rejection leaves state untouched |
| `view.ts` | Builds each viewer's view from whole partitions: **the security boundary** |
| `votes.ts` | Vote order maths |

## Rules

- **Pure:** no DOM, Vue, network, `Date.now()` or randomness. Ids come from `state.nextId`. Timers
  live in the host and send `system` commands.
- **Plain JSON state:** no `Map`, `Date` or class instances, so state can be stored, sent and
  compared as-is.
- **Erasable TypeScript only** (no `enum`, `namespace` or parameter properties), so Node can run
  it by stripping types. Import with the `.ts` extension.
- **Visibility uses partitions:** never filter fields out of a partition in `view`. Put secret data
  in a partition with the right audience.

## Adding a command

1. Add it to the `Command` union in `types.ts`.
2. Add its rule to the table in `permissions.ts`. TypeScript won't compile until you do.
3. Add its handler in `apply.ts`. TypeScript won't compile until you do. Call `reject("...")` for
   invalid input.
4. Add a row to `MATRIX` in `tests/engine/permissions.test.ts`. The "covers every command" test
   fails until you do.
5. If it touches secret data, add it to the generator in `tests/engine/leaks.test.ts`.
6. Add behaviour tests in `tests/engine/apply.test.ts`.

Run `npm run typecheck` and `npx vitest run tests/engine`.
