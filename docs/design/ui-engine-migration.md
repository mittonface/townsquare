# Guide: converting components from Vuex to the game engine

- **Part of:** epic #60, step 1, "Switch the app to `send(command)` + `view`"
- **Branch:** everything lands on `engine-integration`, which merges into `develop` only when the
  whole app (multiplayer e2e included) works again.
- **Read first:** [engine/README.md](../../engine/README.md) and the
  [engine design](game-engine.md).
- **Status: done.** Every component runs on the engine, live games use the `/v2` server
  protocol through `useSession()`, and the Vuex store, `socket.js` and the server's relay are
  deleted (see "After all three groups" below). The rest of this guide is kept as the record of
  how the old store maps onto the engine.

This guide is for converting the remaining components. The foundation (`src/game/`, the Pinia UI
store) and a first vertical slice (`App.vue`, `Intro.vue`, `TownInfo.vue`, `Token.vue`) are
done. Copy the pattern from those files.

## The rules

1. **Game state comes from the engine, never from Vuex or Pinia.** Read it from the client's `view`
   (a `GameView`, see `engine/types.ts`) and change it with `send(command)`.
2. **UI-only state lives in the Pinia store** `useUiStore()` (`src/stores/ui.ts`): zoom, open
   modals, the grimoire/town square toggle, menu, night order toggle, mute, static, art
   preferences, background, mock assignments. Component-local UI state (selection, which seat is
   being swapped, a tab) stays in `data()`.
3. **There is no bridge to the old protocol.** Don't translate engine changes into `socket.js`
   messages. Live games will run on the new server protocol through a `RemoteGameClient`.
4. **No engine changes from a component PR.** If a behaviour has no command, list it under
   [Gaps](#gaps) (or check whether it is already there) and keep the old Vuex path for just that
   behaviour, marked `// GAP: <command>`. Don't invent commands.
5. **Unit tests, `npm run typecheck` and `npm run lint-ci` must pass on every commit.** e2e may be
   red on this branch while live paths are half converted.

## What exists

```
src/game/
  client.ts       GameClient interface; RemoteGameClient (type only)
  clientShared.ts deepFreeze, the notification sound, PlaceholderGameClient (no live game open)
  plugin.ts       createGamePlugin(client), useGame(), sendOrToast(client, command)
  helpers.ts      pure questions about a GameView (roles, seats, names, counts, reminders)
  viewQueries.ts  the engine's night order and vote maths, run on a view
  index.ts        re-exports all of the above
src/stores/
  ui.ts           useUiStore (Pinia)
src/utils/roleImage.js  getImage(role, alignmentIndex, { isImageOptIn, isArtUnofficial })
tests/helpers/game.ts   mountWithGame, testClient, memoryStorage, engine fixtures
```

### `GameClient`

```ts
interface GameClient {
  readonly view: Readonly<Ref<GameView>>;     // replaced after every change, deep-frozen
  readonly me: Readonly<Ref<MemberId | null>>;
  send(command: Command): Promise<{ ok: true } | { ok: false; error: string }>; // never throws
  readonly mode: "local" | "remote";
  dispose(): void;
}
```

`LocalGameClient` (once the offline grimoire, now `tests/helpers/localClient.ts`, the component
tests' harness; `main.js` starts with a `PlaceholderGameClient` instead, #166) holds the whole `GameState`, acts as the local
storyteller (member id `"storyteller"`, created on first run), saves `{ version: 1, state }` under
`townsquare.game.v1` after every command, and runs effects:

| Effect | What the local client does |
| --- | --- |
| `voteClock` `schedule` | one single-shot timer (a new schedule replaces it) that applies `tickVote` as `system` |
| `voteClock` `cancel` | clears the timer |
| `notify` | plays the role sound if `to` is this client's member and the UI isn't muted |
| `analytics` | `track(event, params)` from `src/utils/analytics.js` |

Corrupt, unparseable or incompatible saved data (or a saved game this browser isn't the
storyteller of) is dropped and a fresh game starts. A reload mid-vote restarts the clock. There
is no migration from the old keys (`players`, `edition`, `roles`, `bluffs`, `npcs`). Those keys are
still written by `persistence.js` until it is deleted.

**The vote clock is the client's job.** `Vote.vue` must not run timers. It sends `startVote`,
`pauseVote`, `resumeVote`, `stopVote` and `setVotingSpeed`, and renders `nomination.lockedUpTo`.

## Conventions

### Reading the view and sending commands

Use `setup()` to bring in the client and the UI store, and keep the Options API for everything
else (the existing components are Options API). Return refs at the top level so templates and
`this.` unwrap them:

```js
import { isStoryteller, sendOrToast, useGame } from "../game";
import { useUiStore } from "../stores/ui";

export default {
  setup() {
    const game = useGame();
    return {
      view: game.view, // template: view.public.seats; script: this.view.public.seats
      ui: useUiStore(), // template: ui.isMuted; script: this.ui.toggleModal("roles")
      send: (command) => sendOrToast(game, command),
    };
  },
  computed: {
    isStoryteller() {
      return isStoryteller(this.view);
    },
  },
  methods: {
    async kill(seat) {
      await this.send({ type: "setDead", seat, isDead: true });
    },
  },
};
```

- **`send` is async.** `sendOrToast` awaits it and shows `this.$dialog.toast(error, { type:
  "error" })` on a rejection; it resolves to `true` if the command was applied. Use it for every
  user action. Call `game.send` directly only when you handle the error yourself.
- **No optimistic updates.** Render only what `view` says. The local client updates `view`
  before `send` resolves, so there is no flicker; the remote client will update it when the server
  answers. Exceptions: component-local UI state (an open menu, a text field being edited, the
  2-second "characters sent" highlight) can change immediately.
- **Sequences.** When one action needs two commands (see Gaps), `await` the first and read the
  fresh `this.view` before the second. Stop if the first failed.
- **The view is frozen.** Never sort, splice or assign into it. Copy first (`[...seats].sort()`).
  Things that used to be written onto store objects (`role.selected` in RolesModal,
  `role.firstNightInEdition`) become local `data()` keyed by id.
- **Ids, not indices.** Seats are `SeatId` strings (`view.public.seats` is the order). Pass seat
  ids in props and events (`playerIndex` becomes `seat`). Roles are `RoleId` strings; look the
  definition up with `roleById(view, id)`.
- **Permissions are the engine's.** Hide controls with `isStoryteller(view)` / `mySeat(view)` for
  the UI, but don't re-implement rules: if the engine rejects, the toast explains.
- **Images:** `getImage(role, alignmentIndex, ui)` from `src/utils/roleImage.js` (the UI store has
  the `isImageOptIn` and `isArtUnofficial` fields it reads).

### Who am I (replaces `session.isSpectator` and `session.playerId`)

| Old | New |
| --- | --- |
| `!session.isSpectator` (the storyteller/host) | `isStoryteller(view)` |
| `session.isSpectator` (a player) | `!isStoryteller(view)`; `view.me?.kind` is `"player"` or `"spectator"` |
| `session.playerId` | `view.me?.id` (or `game.me.value`) |
| the player's own seat (`players.find(p => p.id === session.playerId)`) | `mySeat(view)` |
| `session.claimedSeat` | `mySeat(view)` |

### Live-session UI until the remote client lands

The live-session controls (host, join, leave, copy link, the session id, ping, player count,
reconnecting badge) have **no home in `GameView`**: they are connection state, which the
`RemoteGameClient` will expose (expected: a `connection` ref with session id, status and ping,
plus `host()`, `join()` and `leave()`). Until then:

- Leave those paths on Vuex (`this.$store.state.session.sessionId`, `.ping`, `.playerCount`,
  `.isReconnecting`, `session/setSessionId`, `session/setSpectator`) and mark each with
  `// LIVE: remote client`. Keep `Menu.vue`'s `hostSession()` and `joinSession()` methods: `App.vue`
  calls them for [H] and [J].
- Don't add new Vuex reads anywhere else. Everything game-related reads the view, even in a live
  session (it will be the remote client's view).
- Branch on `game.mode === "remote"` only for connection UI, never for game rules.

### Testing a converted component

Use `mountWithGame` from `tests/helpers/game.ts`. It mounts with a `LocalGameClient` seeded with
a fixture state and in-memory storage, a fresh Pinia, an isolated Vuex store (for unconverted
children) and a stubbed `font-awesome-icon`:

```js
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

it("kills a player", async () => {
  // seatedGame(): storyteller "st", players p1..p3 in s1..s3, empty seat s4 labelled "Dan"
  const { wrapper, client, ui } = mountWithGame(Player, {
    state: seatedGame(), // acts as "st" by default when a state is given
    props: { seat: "s1" },
    ui: { isPublic: true },
  });
  await wrapper.find(".kill").trigger("click");
  expect(client.view.value.public.seatsById.s1.isDead).toBe(true);
});
```

- `me: "p1"` mounts as a player; `must(state, as("st"), command)` builds fixture states.
- Assert on `client.view.value` (or `client.state` for the whole state), not on Vuex.
- `testClient()` gives a client with `playSound` and `track` spies, for effect tests; use
  `vi.useFakeTimers()` for the vote clock.
- Error toasts land in `state.toasts` from `@/utils/dialog`; prompts and confirms in
  `state.queue`, answered with `settle(value)`.
- See `tests/unit/components/shell.test.js` for App, Intro, TownInfo and Token.

## Mapping: every Vuex use in `src/components/` and `src/App.vue`

"View" paths are on the `GameView` (`view.` omitted). Helpers are from `src/game`. Commands are
`send({ type, ... })`. "UI" is the Pinia store. "Gap" means there is no engine command for it yet:
see [Gaps](#gaps).

### Root state

| Vuex | Used in | Replacement |
| --- | --- | --- |
| `edition` (`.id`, `.name`, `.author`, `.logo`, `.background`, `.isOfficial`, `.hideTitle`, `.bootlegger`, `.firstNight`, `.otherNight`) | App, TownInfo, Menu, EditionModal, GameStateModal, NightOrderModal, ReferenceModal | `public.script.edition` (same fields; custom scripts have `id: "custom"`) |
| `roles` (Map of script roles) | TownSquare, EditionModal, GameStateModal, ReferenceModal, ReminderModal, RoleModal, RolesModal | `scriptRoles(view)` (array, script order); single role: `roleById(view, id)` |
| `npcs` (Fabled/Loric in play) | Menu, TownSquare, NpcModal, RolesModal, GameStateModal | `npcsInPlay(view)`; ids: `public.npcs` |
| `otherNpcs` (Fabled/Loric you can add) | NpcModal, GameStateModal | `officialRoles` filtered by team `fabled`/`loric` (`engine/reference/index.ts`) plus `public.script.customRoles` of those teams, minus `public.npcs`. Add `availableNpcs(view)` to helpers |
| `otherTravellers` (Travellers not on the script) | RoleModal, ReminderModal | `otherTravellers(public.script)` from `engine/scripts.ts` |
| `bluffs` (3 role objects) | TownSquare, ReminderModal, GameStateModal | storyteller: `grimoire.bluffs` (3 ids or `null`, `roleById` each). Players' own "other characters": gap (notebook) |
| `jinxes` (Map) | ReferenceModal | `officialJinxes(id)` (`engine/reference/index.ts`) plus `roleById(view, id).jinxes` for custom roles |
| `modals.*` | every modal, App, TownSquare | UI `modals.<name>` |
| `grimoire.isNight` | App, TownInfo, Menu | `public.phase.time === "night"`; night number: `public.phase.number` |
| `grimoire.isPublic` | TownSquare, Player, Menu | UI `isPublic` |
| `grimoire.zoom` | Player, Menu | UI `zoom` |
| `grimoire.background` | App, Menu | UI `background` |
| `grimoire.isMenuOpen` | Menu | UI `isMenuOpen` |
| `grimoire.isNightOrder` | TownSquare, Player, Menu | UI `isNightOrder` |
| `grimoire.isMuted`, `.isStatic`, `.isArtUnofficial`, `.isImageOptIn`, `.isMockAssignmentsAllowed` | App, Menu, TownInfo, RolesModal, NpcModal, ReminderModal | UI fields of the same names |
| `grimoire.nightNumber`, `.nightStart`, `.nightEnd` | analytics plugin only | `public.phase.number`; durations: gap (analytics) |

### Root getters

| Vuex | Used in | Replacement |
| --- | --- | --- |
| `getImage(role, alignment)` | Token, Player, ReminderModal, ReferenceModal, NightOrderModal | `getImage(role, alignment, ui)` from `src/utils/roleImage.js` |
| `getFirstNightOrder(id)`, `getOtherNightOrder(id)` | NightOrderModal | `viewNightOrder(view)` (`first` / `other` entries, already sorted, with markers and seats) |
| `clean(id)` | EditionModal | `clean` from `engine/reference/index.ts`; `loadScript` cleans ids itself |
| `rolesJSONbyId` | GameStateModal | `officialRole(id)` / `roleById(view, id)` |
| `customRolesStripped` | socket.js only | nothing (the new protocol sends commands) |

### Root mutations

| Vuex | Used in | Replacement |
| --- | --- | --- |
| `toggleModal(name?)` | App, all modals, TownSquare | UI `toggleModal(name?)` |
| `toggleGrimoire` | App, Menu, `joinSession` | UI `toggleGrimoire(value?)` |
| `toggleMenu`, `toggleNightOrder`, `toggleMuted`, `toggleStatic`, `toggleUnofficial`, `toggleImageOptIn`, `toggleMockAssignments` | Intro, Menu | UI actions of the same names |
| `setZoom`, `setBackground` | Menu | UI `setZoom`, `setBackground` |
| `toggleNight` | Menu ([S] in App is done) | `setPhase { time: "day" \| "night" }`, then `markSeat { seat: null }` at nightfall (gap: one command) |
| `setEdition(official)` | EditionModal, GameStateModal | `setEdition { editionId }` (also clears Fabled/Loric, so drop the `setNpcs({})` before it) |
| `setCustomRoles` + `setEdition({ ...meta, id: "custom" })` | EditionModal | one `loadScript { roles, meta }`: pass the parsed script with `_meta` split off; it cleans ids, drops invalid roles, and adds the script's Fabled/Loric, Djinn and Bootlegger |
| `setNpcs({ npcs: role })` (add one) | NpcModal | `addNpc { roleId }` |
| `setNpcs({ index })` (remove) | TownSquare | `removeNpc { roleId }` |
| `setNpcs([])` / `setNpcs({})` | EditionModal | not needed: `setEdition` / `loadScript` replace them |
| `setNpcs({ npcs: [...] })` (restore) | GameStateModal | gap (game import) |
| `setBluff({ index, role })` | RoleModal (bluff slot = negative `playerIndex`) | `setBluff { index, roleId }` (`roleId: null` for the empty token) |
| `setBluff()` (reset all) | Menu `clearPlayers`, GameStateModal | `setBluff` × 3 with `null` (`clearRoles` also resets bluffs) |

### `players` module

`players.players[i]` becomes a seat id `s = public.seats[i]` with `public.seatsById[s]`:

| Player field | Replacement |
| --- | --- |
| `name` | `seatName(view, s)` (occupant's member name, else the label) |
| `id`, `connected` (a claimed seat) | `seatsById[s].occupant` (a `MemberId`); connected: `members.find(m => m.id === occupant)?.connected` |
| `role` (object) | `seatRole(view, s)?.role` (grimoire, public Traveller, or what I was told) |
| `alignmentIndex` | `seatRole(view, s)?.alignment` (from `grimoire.roles[s].alignment`) |
| `reminders` (UI objects) | `grimoire.reminders[s]` (`{ roleId, text }`); render with `reminderToken(view, r)` |
| `isDead` | `seatsById[s].isDead` |
| `isVoteless` | `seatsById[s].ghostVoteUsed` |
| `hasTwoVotes`, `handRaised`, `pronouns` | `seatsById[s].<same>` |
| `hasResponded[roleId]` | `grimoire.nightProgress[s]?.[roleId]` |
| `isMarked` (unused) / `session.markedPlayer === index` | `public.markedSeat === s` |
| `player.role.firstNightInEdition` etc. (night order badges) | `viewNightNumbers(view)[roleId]` |

| Vuex | Used in | Replacement |
| --- | --- | --- |
| `state.players` | App, TownInfo, Menu, TownSquare, Player, Vote, all seat-aware modals | `public.seats` + `public.seatsById` (see above) |
| getter `players/alive` | Vote | `townStats(view).alive` |
| getter `players/nonTravellers` | TownInfo, RolesModal | `townStats(view).nonTravellers` |
| getter `players/nightOrder` | TownSquare, Player | `viewNightNumbers(view)` (by role id: `{ first, other }`) |
| action `players/randomize` | Menu | shuffle a copy of `public.seats` in the component, then `randomizeSeats { order }` |
| action `players/clearRoles` | Menu | storyteller: `clearRoles`. Player clearing their own notes: `saveNotebook` with emptied `roles`/`reminders` |
| `players/add(name)` | Menu ([A] in App is done) | `addSeat`, then `setSeatLabel { seat, label }` on the new last seat (gap: one command) |
| `players/remove(index)` | TownSquare | `removeSeat { seat, unseat? }` (rejected during a vote; an occupied seat needs `unseat: true`) |
| `players/clear` | Menu | `clearSeats` (also clears the nomination; bluffs: see Gaps) |
| `players/swap([a, b])` | TownSquare | `swapSeats { a, b }` (rejected during a vote) |
| `players/move([from, to])` | TownSquare | `moveSeat { seat, toIndex }` (rejected during a vote) |
| `players/set(players)` | GameStateModal | gap (game import) |
| `players/update` `role` | RoleModal, RolesModal | `assignRole { seat, roleId }` (`null` clears); for a whole bag: `assignRoles { roles: { [seat]: roleId } }` (the component picks randomly) |
| `players/update` `alignmentIndex` | Player, RoleModal | `setAlignment { seat, alignment }` (needs a role on the seat; `assignRole` resets it to 0) |
| `players/update` `reminders` | Player (remove), ReminderModal (add) | `addReminder { seat, reminder: { roleId, text } }`, `removeReminder { seat, index }` |
| `players/update` `isDead` | Player | `setDead { seat, isDead }` |
| `players/update` `isVoteless` | Player | `setGhostVoteUsed { seat, used }` |
| `players/update` `hasTwoVotes` | Player, Menu | `setTwoVotes { seat, hasTwoVotes }` |
| `players/update` `handRaised` | App (done), Player, Menu `lowerHands` | `raiseHand { seat, raised }` (Menu: one per raised seat; gap: one command) |
| `players/update` `hasResponded` | NightOrderModal | `setNightResponded { seat, roleId, responded }` |
| `players/update` `pronouns` | Player | `setPronouns { seat, pronouns }` (storyteller, or the seat's occupant) |
| `players/update` `name` | Player | occupied seat: `setMemberName { member, name }` (storyteller) or `setMyName { name }` (self, when `settings.allowSelfNaming`); empty seat: `setSeatLabel { seat, label }` |
| `players/update` `id` → `""` (storyteller frees a seat) | Player | gap (`unseat`) |
| `players/update` `isMarked` | Player | `markSeat { seat: null }` if `public.markedSeat === s` |
| player-side edits of others' roles/reminders/alignment (spectator branch of `updatePlayer`) | Player, RoleModal, ReminderModal | the player's own notebook: `notebook.roles` / `notebook.reminders`, saved with `saveNotebook { notebook }` (alignment: gap) |

### `session` module

| Vuex | Used in | Replacement |
| --- | --- | --- |
| `session.isSpectator`, `.playerId`, `.claimedSeat` | everywhere | see [Who am I](#who-am-i-replaces-sessionisspectator-and-sessionplayerid) |
| `session.sessionId`, `.playerCount`, `.ping`, `.isReconnecting` | Menu, Player, TownSquare | live session: stay on Vuex, `// LIVE: remote client` |
| `session/setSessionId`, `session/setSpectator` | Menu | live session: stay on Vuex, `// LIVE: remote client` |
| `session/claimSeat(index)` / `(-1)` | TownSquare | `claimSeat { seat }` / `claimSeat { seat: null }` (players only) |
| `session.nomination` (`[nominatorIndex, nomineeIndex]`) | App (done), TownSquare, Player, Vote | `public.nomination` (`{ nominator, nominee }` seat ids, plus clock fields) |
| `session/nomination({ nomination })` (open) | TownSquare | `nominate { nominator, nominee }` |
| `session/nomination()` (close / abort) | Menu, TownSquare, Vote `finish` | `endNomination` (records history; see Gaps for aborting without a record) |
| `session/setNomination` (re-index after seat edits) | TownSquare | not needed: seat ids don't move, and seats can't be reordered during a vote |
| `session.votes[index]` | Player, Vote | `ballots.votes[s]` (`0 \| 1 \| 2`, missing = no vote). A secret vote shows players only their own |
| `session/voteSync([index, value])` / `session/vote` | Player (storyteller override), Vote (own vote) | `vote { seat, value }`; storytellers may set any seat, locked or not |
| `session.lockedVote` | Player, Vote, TownSquare | `public.nomination.lockedUpTo` (same meaning); "is my seat still open": `viewCanStillVote(view, s)` |
| `session/lockVote` (timer ticks) | Vote | nothing: the client's vote clock sends `tickVote` |
| `session.isVoteInProgress` / `session/setVoteInProgress` | Player, Vote | `nomination.inProgress`, `.paused`, `.countingDown`; start: `startVote { countdown }`; pause/resume: `pauseVote` / `resumeVote`; reset: `stopVote` |
| `session.votingSpeed` / `session/setVotingSpeed` | Vote | `nomination.speedMs` / `setVotingSpeed { ms }` (500–4000) |
| vote count (`countVotes(...)` in `utils/vote.js`) | Vote | `viewVoteTally(view)` (`count`, `majority`, `isExile`, `counted`) |
| `session.markedPlayer` / `session/setMarkedPlayer` | Player, Vote, Menu | `public.markedSeat` / `markSeat { seat \| null }` |
| `session.voteHistory` | VoteHistoryModal | `grimoire.voteHistory` (storyteller only; `VoteRecord` has names, `voters`, `count`, `majority`, `kind`) |
| `session/addHistory` | Vote | done by `endNomination` |
| `session/clearVoteHistory` | Menu (host/join), VoteHistoryModal | gap (`clearVoteHistory`) |
| `session.allowSelfNaming` / `session/setAllowSelfNaming` | Player, Menu | `public.settings.allowSelfNaming` / `setSetting { key: "allowSelfNaming", value }` |
| `session.isTwoVotesEnabled` / `session/setTwoVotesEnabled` | Player, Menu | `public.settings.twoVotesEnabled` / `setSetting { key: "twoVotesEnabled", value }` |
| `session.isVoteWatchingAllowed` / `session/setVoteWatchingAllowed` | Player, Menu | `!public.settings.secretVote` / `setSetting { key: "secretVote", value }`. The engine hides other ballots itself, so drop the UI masking |
| `session.isRolesDistributed` / `session/distributeRoles` | Menu, RolesModal, Player | `sendCharacters` (optionally `overrides`, e.g. the Drunk). The 2-second highlight is component/UI state set after a successful send |
| `session.messages` | (unused in components) | nothing |

## Gaps

Old behaviour with no engine command, or a command that doesn't quite match. Each needs an engine
change (four files, see [engine/README.md](../../engine/README.md#adding-a-command)) before the
component that uses it can drop Vuex. All gaps below are **done**: the engine commands exist and
the components use them (no `// GAP:` markers are left).

| # | Old behaviour | Where | Engine change | Workaround (removed) |
| --- | --- | --- | --- | --- |
| 1 | Clear vote history | Menu (new session), VoteHistoryModal | `clearVoteHistory` (storyteller) | done: `clearVoteHistory`. Works locally and live. Menu no longer clears it on hosting |
| 2 | Vote history time column (`timestamp`) | VoteHistoryModal | `endNomination { at?: number }`: the host passes `Date.now()` (the engine can't read the clock), stored on `VoteRecord` | done: `endNomination { at }`; Vote passes `Date.now()`, the modal shows the time from `VoteRecord.at` |
| 3 | History recorded only votes that ran to the end; closing early recorded nothing | Vote `finish` | `endNomination { record: boolean }` (or a separate `cancelNomination`) | done: `endNomination { record }`: closing records only finished votes by default |
| 4 | Ghost vote rule: a dead seat that used its ghost vote can't vote unless it's an exile (`canVote` in Vote.vue) | Vote | `vote` rejects it for non-storytellers | done: the engine rejects it in `vote`; `canIVote` only decides what to show |
| 5 | Storyteller frees a claimed seat (`updatePlayer('id', '')`) | Player | `unseat { seat }` (storyteller; the member stays) | done: `unseat`, "Empty Seat" in the Player menu |
| 6 | Add a named seat in one step | Menu, App [A] | `addSeat { label?: string }` | done: `addSeat { label }`, one command |
| 7 | Set a role and alignment in one step | RoleModal | `assignRole { alignment?: Alignment }` | done: `assignRole { alignment }`, one command |
| 8 | Lower every hand | Menu `lowerHands` | `lowerHands` (storyteller) | done: `lowerHands` |
| 9 | Nightfall takes the nominee off the block | Menu `toggleNight` | `setPhase` to night sets `markedSeat = null` | done: nightfall clears `markedSeat`; Menu sends only `setPhase` |
| 10 | Turning two votes off clears every seat's `hasTwoVotes` | Menu `setTwoVotes` | `setSetting twoVotesEnabled false` clears them | done: the engine clears every `hasTwoVotes`; Menu sends only `setSetting` |
| 11 | Clearing players also reset the bluffs | Menu `clearPlayers` | `clearSeats` resets `grimoire.bluffs` (it already clears roles) | done: `clearSeats` resets the bluffs |
| 12 | Game state export/import (GameStateModal; #14) | GameStateModal | `importGame { script, seats, grimoire }` (storyteller), validated like `loadScript`. Export can be built from the view | done: `importGame` / `exportGame` (`gameToJson`, `importGameJson`); `replaceState` is gone. Hosting seeds the live game with `importGame(exportGame(local))` |
| 13 | Players' own grimoire notes: alignment on others' tokens and their "other characters" (bluff) slots | Player, RoleModal, TownSquare | add `alignments: Record<SeatId, Alignment>` and `bluffs: RoleId[]` to the plaintext `Notebook` | done: `alignments` and `bluffs` in the plaintext notebook: TownSquare, Player, RoleModal and ReminderModal use them |
| 14 | Day and night length analytics (`analyticsPlugin`: `day_end`, `night_end`) | analytics.js | `setPhase` emits an `analytics` effect `{ event: "phase_change", params: { time, nightNumber, playerCount, edition } }`; the host adds the duration from its own clock | done: `src/game/analytics.ts` turns `phase_change` into `day_end` / `night_end` with a `duration`, in the local client and (the server sends analytics effects to the sender) the remote one. `nominate`, `setSetting` and `sendCharacters` emit the old client's other events |
| 15 | Robust input: `setPronouns`, `setSeatLabel`, `setMyName`, `setMemberName` call `.trim()` on the payload and crash on a non-string (the local client turns it into an error; the server must not crash) | engine slices | validate `typeof === "string"` and `reject` | n/a (affects the server) |
| 16 | Reminder token data (`{ role, team, edition, image, imageAlt, name }` stored on the player) | Player, ReminderModal | none: the engine stores `{ roleId, text }`; Good/Evil/custom notes use `roleId: "good" \| "evil" \| "custom"` | `reminderToken(view, reminder)` builds the UI object |

Engine nice-to-have (not a gap): `nightOrder` and the vote maths take a `GameState` but read only
`public`, `grimoire` and `ballots`. Narrowing their parameter to
`Pick<GameState, "public" | "grimoire" | "ballots">` would remove the cast in `viewQueries.ts`.

## Suggested split for the remaining components

Three groups that can run in parallel. Each owns its files outright; shared files are touched in
the small, append-only ways listed.

| Group | Components (and their tests) | Main commands | Notes |
| --- | --- | --- | --- |
| **A. Town square** | `TownSquare.vue`, `Player.vue`, `modals/RoleModal.vue`, `modals/ReminderModal.vue` | seats (`removeSeat`, `swapSeats`, `moveSeat`, `claimSeat`), grimoire (`assignRole`, `setAlignment`, `addReminder`, `removeReminder`, `setBluff`), seat status (`setDead`, `setGhostVoteUsed`, `setTwoVotes`, `setPronouns`, `raiseHand`, `markSeat`), names, `nominate`, `removeNpc`, the storyteller's ballot override (`vote`), `saveNotebook` | Props change from `playerIndex` to `seat` ids (RoleModal/ReminderModal are TownSquare's children, so they move together). Bluff slots: pass `bluff: 0..2` instead of a negative index |
| **B. Voting and the menu** | `Vote.vue`, `Menu.vue`, `modals/VoteHistoryModal.vue`, `modals/GameStateModal.vue` | voting (`startVote`, `pauseVote`, `resumeVote`, `stopVote`, `setVotingSpeed`, `vote`, `endNomination`, `markSeat`), `setPhase`, `setSetting`, `randomizeSeats`, `clearSeats`, `clearRoles`, `sendCharacters`, `addSeat` | Keep `Vote.vote(boolean)` and `Menu.hostSession()` / `joinSession()`: `App.vue` calls them. Vote.vue loses its timers. Live-session parts stay on Vuex (`// LIVE`) |
| **C. Script and reference** | `modals/EditionModal.vue`, `modals/NpcModal.vue`, `modals/RolesModal.vue`, `modals/ReferenceModal.vue`, `modals/NightOrderModal.vue` | `setEdition`, `loadScript`, `addNpc`, `assignRoles`, `sendCharacters`, `setNightResponded` | `availableNpcs(view)` helper. RolesModal's selection becomes local state keyed by role id (the view is frozen). NightOrderModal renders `viewNightOrder(view)` |

Shared files:

- `src/game/helpers.ts` / `index.ts`: put a group's new helpers in its own file
  (`src/game/townSquare.ts`, `src/game/voting.ts`, `src/game/script.ts`) and add one `export *`
  line to `src/game/index.ts`.
- `App.vue`, `Token.vue`, `Intro.vue`, `TownInfo.vue`, `src/stores/ui.ts`: already converted;
  change only if a group needs a new UI field (add it to `ui.ts`, its test and, while Vuex
  readers remain, `UI_FIELDS` in `vuexUiSync.js`).
- Engine gaps: one engine PR per gap, not inside a component PR.

### After all three groups

1. Done: deleted `src/store/` (`createStore.js`, `modules/`, `persistence.js`, `socket.js`),
   `src/stores/vuexUiSync.js`, `src/utils/vote.js`, `analyticsPlugin`, the `vuex` dependency and
   the old store tests in `tests/unit/store/` and `tests/unit/socket/`.
2. Done: live games run on the `RemoteGameClient` and the multiplayer e2e is green, with reload
   and leak scenarios added.
