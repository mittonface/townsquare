# Game engine

A pure TypeScript module that owns the game state. The same code runs in the browser (the
offline grimoire, `src/game/localClient.ts`) and on the server (live games, `server/v2.js`).
See [ADR 0001](../docs/adr/0001-server-responsibilities-and-voice.md) and the
[engine design](../docs/design/game-engine.md); progress is tracked in #60.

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
| `core.ts` | What slices are built from: `Slice`, `Rule`, `Handler`, `reject`, `requireSeat`, `requireMember`, `actorId`, `vacate`, the `storyteller` and `system` rules, the limits (`MAX_SEATS`, `MAX_NAME`, `MAX_TEXT`, `MAX_REMINDERS`, `MAX_ID`), and the `command`, `validId` and `validName` validators |
| `validate.ts` | A small validator toolkit (`string`, `integer`, `literal`, `boolean`, `nullable`, `optional`, `union`, `array`, `record`, `object`, `json`, `refine`): checks untrusted input and infers its type |
| `slices/*.ts` | One file per area. Each owns its command union and, for every command, what a valid payload is (`validate`), who may issue it (`allowed`) and what it does (`apply`) |
| `slices/index.ts` | The registry: merges the slices. **Don't edit it to add a command** |
| `permissions.ts` | `permissions` and `isAllowed`, read from the slices: **the only place permissions are checked** |
| `apply.ts` | `validateCommand`, and `apply`: validates the command, checks permissions, then runs its handler on a cloned draft; a rejection leaves state untouched |
| `invariants.ts` | `checkInvariants(state)`: what every state must satisfy, whatever commands were sent (used by the fuzz and leak tests) |
| `state.ts` | `createGame()` and small read-only queries, including `seatDisplayName(state, seat)` (the occupant's member name, else the seat's label, else `""`) |
| `view.ts` | Builds each viewer's view from whole partitions: **the security boundary** |
| `votes.ts` | Vote order maths; takes any `GameData` (a `GameState` or a `GameView`) |
| `reference/` | Official roles, editions, jinxes and night sheet (JSON synced from upstream) and typed accessors, `clean()` |
| `scripts.ts` | Custom script parsing; `roleOf`, `isTraveller`, `isNpc`, `otherTravellers` for the script in play |
| `protocol.ts` | The live session wire messages (`/v2`), shared by the server and the app; see `server/README.md` |
| `result.ts` | `resolveAlignment`, `playerResult` and `gameRecord`: the side and win/loss rules, and the record `endGame` emits as the `gameEnded` effect |
| `nightOrder.ts` | `nightOrder(state or view)` (the night sheet) and `nightNumbers` (grimoire badges); pure |

### Effects

`apply` returns effects for the host to perform; the engine never performs them itself. The
offline grimoire (`src/game/localClient.ts`) and the server (`server/v2.js`) are the hosts:

| Effect | Who performs it |
| --- | --- |
| `notify` | Plays the role sound for `to`. The server forwards it to that member's sockets only |
| `voteClock` | One single-shot timer that applies `tickVote` as `system`: in the browser offline, on the server live |
| `gameEnded` | The server writes game history from it (phase 5). It holds the characters, so it is never sent to clients, and the offline grimoire ignores it |
| `analytics` | `src/game/analytics.ts` reports it, turning `phase_change` into `day_end` / `night_end` with a duration from its own clock. The server forwards it to the socket that sent the command |
| `storytellerChanged` | Someone became a storyteller (promoted, or claiming the role). Public; the server logs it. Clients show `public.storytellerNotice`, which carries the same news |

### Claiming the storyteller role

When no storyteller is left (ADR 0001 §3), the host (not the engine: it has no clock) starts a
grace timer once no storyteller is connected. If none is back when it fires, it sends
`openStorytellerClaims` as `system`; a storyteller reconnecting makes it send
`closeStorytellerClaims`. Claims count as open only while `public.claimsOpen` is set **and** no
storyteller is connected (`storytellerClaimsOpen`), so a returning storyteller closes them at
once. The first player or spectator to send `claimStoryteller` becomes a storyteller and sees the
whole grimoire (by design); a player leaves their seat, and `public.storytellerNotice` tells
everyone who claimed it.

### Names

Seats are unnamed. A seat's name on screen is its occupant's **member** name (later the player's
account username), shown by `seatDisplayName`. `Seat.label` is an optional storyteller note for
seats nobody has claimed (in-person games). Names come from accounts: `setMemberName` is
`system`-only, the host's way to apply a changed display name (even mid-game); nobody in the game
can rename anyone.

### Slices

| Slice | Commands |
| --- | --- |
| `membership` | `addMember`, `removeMember`, `setConnected`, `setMemberName` |
| `seats` | `addSeat`, `addSeats`, `setSeatCount`, `removeSeat`, `setSeatLabel`, `claimSeat`, `unseat`, `setDead`, `raiseHand`, `lowerHands`, `moveSeat`, `swapSeats`, `randomizeSeats`, `clearSeats`, `setPronouns`, `setGhostVoteUsed`, `setTwoVotes`, `markSeat` |
| `grimoire` | `assignRole`, `assignRoles`, `setAlignment`, `addReminder`, `removeReminder`, `setBluff`, `setNightResponded`, `clearRoles`, `clearVoteHistory` |
| `telling` | `sendCharacters` |
| `phase` | `setPhase`, `setSetting` |
| `voting` | `nominate`, `vote`, `startVote`, `pauseVote`, `resumeVote`, `stopVote`, `setVotingSpeed`, `tickVote`, `endNomination` |
| `script` | `setEdition`, `loadScript`, `addNpc`, `removeNpc` |
| `endgame` | `revealGrimoire`, `endGame`, `resetGame` |
| `notebook` | `saveNotebook` |
| `storytellers` | `requestPromotion`, `respondToPromotion`, `removeStoryteller`, `stepDown`, `openStorytellerClaims`, `closeStorytellerClaims`, `claimStoryteller` |
| `game` | `importGame` (and the pure `exportGame` helper that produces its payload) |

### Voting rules

- **Ghost votes:** a player can't vote for a dead seat that has used its ghost vote, unless the
  nominee has a public `travellerRole` (an exile). Storytellers can set any seat's vote.
- **History:** `endNomination { at?, record? }` closes the nomination. By default it is recorded
  only if the vote ran to the end (every seat locked), as in the old app; `record: true` or
  `false` overrides that. `at` is the host's timestamp (the engine never reads the clock) and is
  stored on the `VoteRecord`.

### Import and export

`exportGame(stateOrView)` returns the script (an official edition as `{ editionId }`, a custom
script as `loadScript`'s `{ roles, meta }`), the Fabled/Loric in play, the seats (without the
derived `travellerRole`) and the grimoire (without the vote history and `revealed`). It needs
the grimoire, so it takes a `GameState` or a storyteller's view, and throws otherwise.

`importGame { script, npcs, seats, grimoire }` (storyteller) takes exactly that. The script is
validated and parsed as `loadScript` does; everything else is refused, not repaired, if odd:
unknown fields, seat ids not of the engine's `s<n>` form, duplicate seats or occupants, grimoire
entries for seats not imported, and Fabled/Loric not on the script. Occupants who aren't players
in this game leave their seat empty. Members, `told`, notebooks, requests, the phase, settings
and the vote history are kept; the nomination must be closed, the marked seat is cleared, and the
grimoire is hidden again (`revealed: false`). `nextId` moves past the imported seat ids.

Tests mirror the slices: `tests/engine/<slice>.test.ts` (behaviour), `tests/engine/matrix/<slice>.ts`
(permission matrix rows) and `tests/engine/arbitraries/<slice>.ts` (leak and fuzz test generators,
aggregated in `arbitraries/index.ts`). `core.test.ts`, `permissions.test.ts`, `leaks.test.ts`,
`validate.test.ts` (every command's valid and invalid payloads) and `fuzz.test.ts` (hostile
commands must never throw or break `checkInvariants`) hold the generic tests.

## Rules

- **Pure:** no DOM, Vue, network, `Date.now()` or randomness. Ids come from `state.nextId`. Timers
  live in the host and send `system` commands.
- **Plain JSON state:** no `Map`, `Date` or class instances, so state can be stored, sent and
  compared as-is.
- **Erasable TypeScript only** (no `enum`, `namespace` or parameter properties), so Node can run
  it by stripping types. Import with the `.ts` extension.
- **Visibility uses partitions:** never filter fields out of a partition in `view`. Put secret data
  in a partition with the right audience.
- **Commands are untrusted:** the server applies commands from any client. Handlers receive only
  payloads their validator accepted, but look ids up with `Object.hasOwn` (or `requireSeat`,
  `requireMember`), never `in` or a bare index, so names like `constructor` can't reach
  `Object.prototype`.

## Adding a command

To add a command to an existing slice `<slice>`, edit only these five files:

1. `engine/slices/<slice>.ts`: add it to the slice's command union, then add an entry to the slice
   object with
   - `validate`: the payload's validator, usually `command("<type>", { field: validator, ... })`
     from `core.ts` with the combinators in `validate.ts`. Bound everything a client controls:
     ids with `validId`, names with `validName`, numbers with `integer({ min, max })`, lists and
     maps with `max`/`maxKeys`, free text with `string({ max })`.
   - `allowed`: who may issue it.
   - `apply`: what it does. Call `reject("...")` for input that's well-formed but not allowed in
     the current state (an unknown seat, a locked vote).

   TypeScript won't compile until all three exist, and only if the validator produces exactly
   the command's type.
2. `tests/engine/validate.test.ts`: add valid and invalid payloads (including boundary values) to
   `cases`. TypeScript won't compile until you do.
3. `tests/engine/matrix/<slice>.ts`: add a row with a sample command and exactly which of the six
   actors may issue it. TypeScript won't compile until you do.
4. `tests/engine/arbitraries/<slice>.ts`: if it touches secret data, or could change what anyone
   sees, add a weighted generator so the leak and fuzz tests send it. Use the `GRIM-`, `REM-` and
   `NOTE-` markers for secret values.
5. `tests/engine/<slice>.test.ts`: behaviour tests (create the file if the slice has none yet).

If the command adds state, add what must always hold of it to `engine/invariants.ts`.

You don't touch `types.ts`'s `Command` union, `slices/index.ts`, `permissions.ts`, `apply.ts`,
`permissions.test.ts`, `leaks.test.ts` or `fuzz.test.ts`. You may still need `types.ts` and
`state.ts` if the command adds new state, and `view.ts` if that state needs a new audience.

A new slice (rare) also needs an entry in `Command` in `types.ts`, in `slices/index.ts`, and in
the aggregators in `permissions.test.ts` and `tests/engine/arbitraries/index.ts`.

Run `npm run typecheck` and `npx vitest run tests/engine`.
