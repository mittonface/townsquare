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
| `types.ts` | State, partitions, views, `Effect`s, and `Command` composed from the slices' unions |
| `core.ts` | What slices are built from: `Slice`, `Rule`, `Handler`, `reject`, `requireSeat`, `requireMember`, `actorId`, `vacate`, and the `storyteller` and `system` rules |
| `slices/*.ts` | One file per area. Each owns its command union and, for every command, who may issue it (`allowed`) and what it does (`apply`) |
| `slices/index.ts` | The registry: merges the slices. **Don't edit it to add a command** |
| `permissions.ts` | `permissions` and `isAllowed`, read from the slices: **the only place permissions are checked** |
| `apply.ts` | Runs a command's handler on a cloned draft; a rejection leaves state untouched |
| `state.ts` | `createGame()` and small read-only queries, including `seatDisplayName(state, seat)` (the occupant's member name, else the seat's label, else `""`) |
| `view.ts` | Builds each viewer's view from whole partitions: **the security boundary** |
| `votes.ts` | Vote order maths |
| `reference/` | Official roles, editions, jinxes and night sheet (JSON synced from upstream) and typed accessors, `clean()` |
| `scripts.ts` | Custom script parsing; `roleOf`, `isTraveller`, `isNpc`, `otherTravellers` for the script in play |
| `protocol.ts` | The live session wire messages (`/v2`), shared by the server and the app; see `server/README.md` |
| `nightOrder.ts` | `nightOrder(state)` (the night sheet) and `nightNumbers` (grimoire badges); pure |

### Names

Seats are unnamed. A seat's name on screen is its occupant's **member** name (later the player's
account username), shown by `seatDisplayName`. `Seat.label` is an optional storyteller note for
seats nobody has claimed (in-person games). `setMyName` lets a member rename themselves while the
`allowSelfNaming` setting is on; `setMemberName` lets a storyteller rename anyone, always.

### Slices

| Slice | Commands |
| --- | --- |
| `membership` | `addMember`, `setConnected`, `setMyName`, `setMemberName` |
| `seats` | `addSeat`, `addSeats`, `setSeatCount`, `removeSeat`, `setSeatLabel`, `claimSeat`, `setDead`, `raiseHand` |
| `grimoire` | `assignRole`, `addReminder`, `removeReminder` |
| `telling` | `sendCharacters` |
| `phase` | `setPhase`, `setSetting` |
| `voting` | `nominate`, `vote`, `endNomination` |
| `script` | `setEdition`, `loadScript`, `addNpc`, `removeNpc` |
| `endgame` | `revealGrimoire` |
| `notebook` | `saveNotebook` |
| `storytellers` | `requestPromotion`, `respondToPromotion`, `removeStoryteller`, `stepDown` |

Tests mirror the slices: `tests/engine/<slice>.test.ts` (behaviour), `tests/engine/matrix/<slice>.ts`
(permission matrix rows) and `tests/engine/arbitraries/<slice>.ts` (leak-test generators).
`core.test.ts`, `permissions.test.ts` and `leaks.test.ts` hold the generic tests and aggregators.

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

To add a command to an existing slice `<slice>`, edit only these four files:

1. `engine/slices/<slice>.ts`: add it to the slice's command union, then add an entry with
   `allowed` (who may issue it) and `apply` (what it does) to the slice object. TypeScript won't
   compile until both exist. Call `reject("...")` for invalid input. Shared helpers are in
   `core.ts`.
2. `tests/engine/matrix/<slice>.ts`: add a row with a sample command and exactly which of the six
   actors may issue it. TypeScript won't compile until you do.
3. `tests/engine/arbitraries/<slice>.ts`: if it touches secret data, or could change what anyone
   sees, add a weighted generator so the leak tests send it. Use the `GRIM-`, `REM-` and `NOTE-`
   markers for secret values.
4. `tests/engine/<slice>.test.ts`: behaviour tests (create the file if the slice has none yet).

You don't touch `types.ts`'s `Command` union, `slices/index.ts`, `permissions.ts`, `apply.ts`,
`permissions.test.ts` or `leaks.test.ts`. You may still need `types.ts` and `state.ts` if the
command adds new state, and `view.ts` if that state needs a new audience.

A new slice (rare) also needs an entry in `Command` in `types.ts`, in `slices/index.ts`, and in
the aggregators in `permissions.test.ts` and `leaks.test.ts`.

Run `npm run typecheck` and `npx vitest run tests/engine`.
