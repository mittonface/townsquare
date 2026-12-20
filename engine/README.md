# Game engine

A pure TypeScript module that owns the game state. It runs on the server (live games,
`server/v2.js`) and in the component tests' harness (`tests/helpers/localClient.ts`, once the
offline grimoire, which the app no longer has). The browser app only uses its views and types.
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
| `apply.ts` | `validateCommand`, and `apply`: validates the command, checks permissions, then runs its handler on a cloned draft; a rejection leaves state untouched. Adds `conversationsChanged` when anyone's location changed, whatever the command |
| `normalize.ts` | `normalizeState(saved)`: a copy with fields added since the state was saved set to their `createGame()` defaults. Hosts call it on every state they load (the server's session store, the offline grimoire's localStorage). **Add to it whenever you add state** |
| `invariants.ts` | `checkInvariants(state)`: what every state must satisfy, whatever commands were sent; `checkTransition(prev, next, command)`: what each step must satisfy (ghost votes spent, #361). Both used by the fuzz, leak and property tests |
| `state.ts` | `createGame()`, `emptyGrimoire()`, `emptyBallots()`, `resetSeatTokens(state)`, and small read-only queries shared by the slices (`kindOf`, `actorKind`, `isStorytellerMember`, `anyStoryteller`, `isNight`, `travellerRoleFor`), including `seatDisplayName(state, seat)` (the occupant's member name, else the seat's label, else `""`), `locationOf(state, member)` and `locations(state)` (a conversation id, or `null` for the town square) |
| `view.ts` | Builds each viewer's view from whole partitions: **the security boundary** |
| `avatars.ts` | Member avatars (#150): `Avatar`, `BUILTIN_AVATARS`, the URL shapes and `validAvatar`, `avatarFromStored` (an account's stored value to URLs) |
| `characterRules.ts` | Character rules (#349): a character in play turns a rule on by default (`CHARACTER_RULES`); `public.characterRules` says which public rules are in play and on, `grimoire.characterRules` the hidden ones (`hidden: true`, #356: players see only their effect), `ruleActive(state or view, rule)` reads either, `settleCharacterRules` keeps them in step with the grimoire. A rule with `endsOnDeath` switches off when its character dies and on when it lives again (storytellers can still switch it). The Matron's rule ends players' private chats; the Organ Grinder's (hidden) makes votes secret (`votesSecret` in votes.ts); the Voudon's (#350) changes who votes and the block |
| `votes.ts` | Vote order maths, and who is on the block (#297); takes any `GameData` (a `GameState` or a `GameView`). Votes per seat (#359): `seatVoteWeight(state, seat)`. Ghost votes (#361): `spendsGhostVote(state, seat)` and `ghostVotesSpent(state)` take a full `GameState`. Secret votes (#356): `votesSecret` (the Secret Vote setting or the Organ Grinder's hidden rule; the same answer on a player's view) and `blockHidden`. The Voudon's rules (#350): `voudonRulesOn`, `voudonVoting(state)`, `barredByVoudon(state, seat)` |
| `reference/` | Official roles, editions, jinxes and night sheet (JSON synced from upstream) and typed accessors, `clean()` |
| `scripts.ts` | Custom script parsing; `roleOf`, `isTraveller`, `isNpc`, `otherTravellers` for the script in play |
| `protocol.ts` | The live session wire messages (`/v2`), shared by the server and the app; see `server/README.md` |
| `result.ts` | `resolveAlignment`, `playerResult` and `gameRecord`: the side and win/loss rules, and the record `endGame` emits as the `gameEnded` effect |
| `nightOrder.ts` | `nightOrder(state or view)` (the night sheet) and `nightNumbers` (grimoire badges); pure |

### Effects

`apply` returns effects for the host to perform; the engine never performs them itself. The
server (`server/v2.js`) and the test harness (`tests/helpers/localClient.ts`, "the offline
grimoire" below) are the hosts:

| Effect | Who performs it |
| --- | --- |
| `notify` | Plays the role sound for `to` (`reason`: `characterSent`, `promotion`, or `recall`, a storyteller's Recall to Town Square, which also asks them back). The server forwards it to that member's sockets only |
| `voteClock` | One single-shot timer that applies `tickVote` as `system`: in the browser offline, on the server live |
| `pickClock` | The pick vote's countdown (#355): one single-shot timer that applies `tickPick` as `system`, on the server |
| `gameEnded` | The server writes game history from it (phase 5). It holds the characters, so it is never sent to clients, and the offline grimoire ignores it |
| `conversationsChanged` | `locations`: where every member now is (a conversation id, or `null` for the town square), spectators included. For the voice layer to recompute who hears whom. It reveals spectators, so it is never sent to clients; the server drops it for now and the offline grimoire ignores it |
| `storytellerChanged` | Someone became a storyteller (promoted, or claiming the role). Public; the server logs it. Clients show `public.storytellerNotice`, which carries the same news |
| `chatMessage`, `chatMessageRemoved` | A chat message was sent, or a storyteller removed one: the server records it in history (`game_messages`). They name private threads and spectators, so they are never sent to clients; the offline grimoire ignores them |

### Claiming the storyteller role

When no storyteller is left (ADR 0001 §3), the host (not the engine: it has no clock) starts a
grace timer once no storyteller is connected. If none is back when it fires, it sends
`openStorytellerClaims` as `system`; a storyteller reconnecting makes it send
`closeStorytellerClaims`. Claims count as open only while `public.claimsOpen` is set **and** no
storyteller is connected (`storytellerClaimsOpen`), so a returning storyteller closes them at
once. The first player or spectator to send `claimStoryteller` becomes a storyteller and sees the
whole grimoire (by design); a player leaves their seat (but not their conversation), a spectator
listening in a conversation is now listed there, and `public.storytellerNotice` tells everyone
who claimed it.

### Names

Seats are unnamed. A seat's name on screen is its occupant's **member** name (later the player's
account username), shown by `seatDisplayName`. `Seat.label` is an optional storyteller note for
seats nobody has claimed (in-person games). Names come from accounts: `setMemberName` is
`system`-only, the host's way to apply a changed display name (even mid-game); nobody in the game
can rename anyone.

### Avatars

A member's `avatar` (#150, `avatars.ts`) is `{ src, still }`: two URLs on the site's own origin
(a built-in `/static/avatars/<id>.svg`, or an upload `/avatars/<key>.webp` and its first frame
`/avatars/<key>-still.webp`), or absent for none. Like names they come from accounts: the host
passes one with `addMember` and applies changes with `setMemberAvatar` (`system` only, day or
night). It lives on the member, so it reaches exactly the views the member does: never a
spectator's to players (covered by the leak tests). Show `still` to viewers who prefer reduced
motion (`src/components/AvatarImage.vue`).

### Pronouns

A member's `pronouns` (#307) are the account's: trimmed free text of 1 to `MAX_NAME` characters,
or absent for none. The host passes them with `addMember` and applies changes with
`setMemberPronouns` (`system` only, day or night; `""` removes them). Like avatars they live on the
member, so a spectator's never reach players (covered by the leak tests).

A seat's own `pronouns` are the storyteller's note for an **empty** seat (`setPronouns`, storyteller
only, refused on an occupied seat), like its label. An occupied seat shows its occupant's account
pronouns: `seatPronouns(state, seat)` is the occupant's `pronouns ?? ""` when occupied, else the
seat's. Nobody in the game sets an occupant's pronouns. An occupied seat's own `pronouns` are always
`""` (an invariant): `claimSeat` drops the note, `vacate` and `unseat` clear them, `importGame`
keeps only an empty seat's, and `normalizeState` drops an occupied seat's from older saved states.

### Sandbox games and bots

A **sandbox game** (#248) has `public.sandbox` set: only the host decides,
with `createGame(edition, { sandbox: true })`, and no command changes it.
Only there may the host add **bots**: `addMember` with `bot: true`, always
players (`member.bot`; `checkInvariants` finds a bot outside a sandbox).
The engine treats a bot like any player; the server drives it and keeps
sandbox games out of history (`server/README.md`).

### Showing the Grimoire to one player

For the Spy and the Widow (#353), or a house rule: `showGrimoire` (storyteller, any occupied
seat) stores a snapshot of the Grimoire for that seat's player in `shownGrimoires`: the
characters with their alignments, the reminders and the Demon bluffs, never the vote history,
night checkmarks, chat, notebooks or told characters. Showing it again refreshes it. Only that
player's view has it, as `shownGrimoire`; every other view, storytellers' included, is exactly
what it would be with nothing shown (the leak tests check this for every viewer), so the server
sends nobody else anything and nobody can tell at night. It ends with `hideGrimoire`
(storyteller, a no-op when nothing is shown), `closeGrimoire` (the player), and through
`settleShownGrimoires` at the next phase change (dawn) or when the player leaves the seat, the
game or the player role; `resetGame` and `importGame` clear it.

### Slices

| Slice | Commands |
| --- | --- |
| `membership` | `addMember`, `removeMember`, `setConnected`, `setMemberName`, `setMemberAvatar`, `setMemberPronouns`, `assignListener`, `pruneListeners` |
| `seats` | `addSeat`, `addSeats`, `setSeatCount`, `removeSeat`, `removeEmptySeat`, `setSeatLabel`, `claimSeat`, `unseat`, `setDead`, `raiseHand`, `lowerHands`, `moveSeat`, `swapSeats`, `randomizeSeats`, `clearSeats`, `setPronouns`, `setGhostVoteUsed`, `restoreGhostVotes`, `setTwoVotes`, `setUgHat`, `markSeat` |
| `grimoire` | `assignRole`, `assignRoles`, `setAlignment`, `addReminder`, `removeReminder`, `setBluff`, `setNightResponded`, `clearRoles`, `clearVoteHistory` |
| `telling` | `sendCharacters`, `tellPlayer`, `clearTold`, `showGrimoire`, `hideGrimoire`, `closeGrimoire` (and `settleShownGrimoires`, which `apply` runs after every command) |
| `cameras` | `setCamerasOff`, `setCameraBlocked` (and `settleCameras`, which `apply` runs after every command) |
| `characterRules` | `setCharacterRule` (and `settleRules`, which `apply` runs after every command: the rules follow the grimoire, then the game follows the rules that are on) |
| `phase` | `setPhase`, `setSetting`, `setTimer`, `clearTimer` |
| `picks` | `startPick`, `pick`, `tickPick`, `endPick` (and `settlePick`, which `apply` runs after every command) |
| `voting` | `nominate`, `vote`, `startVote`, `pauseVote`, `resumeVote`, `stopVote`, `setVotingSpeed`, `tickVote`, `endNomination` |
| `script` | `setEdition`, `loadScript`, `addNpc`, `removeNpc` |
| `endgame` | `revealGrimoire`, `revealSeat`, `endGame`, `resetGame` (and `settleReveals`, which `apply` runs after every command) |
| `notebook` | `saveNotebook` |
| `storytellers` | `requestPromotion`, `respondToPromotion`, `removeStoryteller`, `stepDown`, `openStorytellerClaims`, `closeStorytellerClaims`, `claimStoryteller`, `raiseStorytellerHand` (and `settleStorytellerHands`, which `apply` runs after every command) |
| `game` | `importGame` (and the pure `exportGame` helper that produces its payload) |
| `conversations` | `startConversation`, `inviteToConversation`, `respondToInvite`, `requestToJoin`, `respondToJoinRequest`, `enterConversation`, `enterRoom`, `leaveConversation`, `recallToTownSquare` (and `settleConversations`, which other slices call) |
| `chat` | `sendMessage`, `deleteMessage` (and `settleChat`, which `apply` runs after every command) |
| `roshambo` | `startRoshambo`, `chooseRoshambo`, `endRoshambo` (and `settleRoshambo`, which `apply` runs after every command) |
| `wakes` | `sendWake`, `answerWake`, `dismissWake`, `clearWakes` (and `settleWakes`, which `apply` runs after every command) |
| `wraith` | `setWraithMode`, `setWraithCatchChance`, `setWraithStyle`, `pullInWraith` (and `settleWraith`, which `apply` runs after every command) |

### Conversations

Who is talking with whom ([ADR 0001](../docs/adr/0001-server-responsibilities-and-voice.md),
"Conversation rules"). Every member is in exactly one place: the **town square** (the default,
open day and night) or one private conversation.

- **State:** `conversations` holds each conversation (`id`, `members`, `createdBy`), pending
  `invites` and `joinRequests`. It **never holds a spectator**, so players can be shown it.
  Where spectators are listening is the separate `spectatorLocations` partition (storytellers
  only; a spectator sees their own). Everyone not listed is in the town square.
- **Starting:** `startConversation { with }` (storytellers any time, players by day only) moves
  the starter into a new conversation at once and invites the others; an invitee moves only if
  they accept (`respondToInvite`). Spectators can't start one or be invited.
  Anyone in a conversation invites more people with `inviteToConversation { conversation, with }`
  (storytellers any time, players by day).
- **Joining:** a player sends `requestToJoin` (by day); any one current member approves it with
  `respondToJoinRequest`. Storytellers (listed, so seen) and spectators (never listed) just
  `enterConversation`, day or night. `leaveConversation` returns you to the town square.
- **Public rooms (#125):** five fixed places (`PUBLIC_ROOMS`: Potion Shop, Tower, Cathedral,
  Campfire, Riverside) anyone walks into by day with `enterRoom { room }`, no invite; still one
  place per member (`roomOccupants`, member to room). A room is a place like any other:
  storytellers and players there are listed to everyone, hear each other and leave the town
  square's audio (`voiceFor`). Spectators there listen only and are hidden from everyone but
  storytellers, as in private conversations. Nightfall closes the rooms: everyone in them
  returns to the town square, and `enterRoom` is refused until day.
- **Ending:** a conversation ends when nobody is left in it; someone left alone stays (and can
  invite others, who can ask to join) until they leave (#188). At night it
  also needs a storyteller: nightfall ends player-only conversations (their members, spectators
  included, return to the town square) and drops join requests and players' invites; a
  storyteller's invites stand. Dead players have the same abilities as the living.
- **Night visibility (#164):** at night a player doesn't see who the storytellers are talking
  to. In their view (`view.ts`, `asSeenAtNight`) a conversation they aren't in lists only its
  storytellers ("the storyteller is busy"), or is left out if it has none (a player waiting for a
  storyteller, #132), and the players in it are, everywhere in the view, in the town square: also
  in the viewer's voice lists, which is safe because the hidden player's own allow list still
  leaves the viewer out (the app shows someone speaking only when it receives their microphone).
  The leak test checks a player's whole night view equals the view of the same state with those
  players moved to the square. By day, and for storytellers and spectators, nothing changes.
- **Recall (#244):** `recallToTownSquare` (storytellers) asks everyone away from the square
  (chats, rooms, listening spectators; not the sender) to come back, as one `notify`
  (`reason: "recall"`) each. Nobody moves and the state is unchanged (but the version), so no
  view changes: a player in the square learns nothing, not even that a recall happened. With
  nobody away it is refused.
- **Settling:** `settleConversations(draft)` restores all of this after anything that could
  break it; `removeMember`, `setPhase`, promotion, `claimStoryteller`,
  `removeStoryteller` and `stepDown` call it. A storyteller who becomes a spectator returns to
  the town square, from a public room too (and is forgotten as `createdBy`); a player or spectator who becomes a
  storyteller (promoted or claiming) stays where they were, now listed. Seats don't
  matter: conversations are between members, so leaving a seat changes nothing.

### Text chat

Text chat in live games (#112, `slices/chat.ts`). Night changes nothing, and private threads
are never revealed, not even at the end of the game. Voice conversations have no text thread.

| Channel | Thread id | Who posts | Who reads |
| --- | --- | --- | --- |
| `public` | `public` | players, storytellers | everyone (spectators too) |
| `neighbour` | `dm:<a>:<b>` (sorted) | a player, to the occupant of a seat **adjacent now** | the two players, storytellers |
| `storyteller` | `st:<player>` | the player (no `to`), any storyteller (`to`: the player) | that player, storytellers |
| `spectators` | `spectators` | spectators, storytellers | spectators, storytellers; **never players** |

- **Neighbours** (`chatNeighbours(public, member)`) are the occupants of the two seats beside
  yours, living or dead. An empty seat isn't skipped: that side has no partner. Without a seat
  you have none. Refusals say the same thing whoever `to` is, so they reveal nothing.
- **Seats change** (#66): a thread stays readable by both players and the storytellers whatever
  happens to the seats; a new message needs them to be neighbours **now**. Moving back continues
  the same thread.
- **Visibility** (`mayReadThread`, used by `view`): a view holds only the whole threads its viewer
  may read. Thread ids are derived from who is in them and message numbers (`n`) count per thread,
  so no id or count reveals another thread. A neighbour thread leaves a player's view when the
  other player leaves the game or becomes a spectator (storytellers keep it).
- **Settling** (`settleChat`, run by `apply` after every command): a sender players can no longer
  see (they left the game, were removed, or became a spectator) loses their id and keeps their
  name: `{ from: null, name }`. The three cases look exactly alike to players, so nothing reveals
  that someone became a hidden spectator (the leak test checks this). Only the spectator room keeps
  a spectator's id; spectators in the room see each other there, and only there (the leak test's
  one exception). History, not the live game, turns a deleted account into "Deleted player".
- **Removed members' ids stay in thread keys** (`st:<id>`, `dm:<a>:<b>`), as they stay in the
  vote history: only storytellers' views and the stored session hold them, because a player's view
  drops a DM whose partner is gone and never holds another player's `st:` thread (tested).
- **Text:** plain text, never HTML: line breaks become `\n`; other control characters, bidi
  overrides and isolates (U+202A-202E, U+2066-2069) and zero-width characters (U+200B-200D,
  U+2060, U+FEFF) are removed, then it's trimmed; 1 to `MAX_CHAT_TEXT` (500) characters (code points). Clients render
  it as text.
- **Caps:** each thread keeps its newest `MAX_THREAD_MESSAGES` (200), oldest dropped first. The cap
  is per thread, not per game, so one thread's traffic never changes what another's readers see.
  History has every message (the server writes each as it's sent). The server rate-limits
  `sendMessage` per member.
- **Moderation:** `deleteMessage { thread, n }` (storytellers, any thread) leaves a **tombstone**:
  `removed: true`, text `""`. Readers see that something was removed and the numbering has no
  silent gaps; the text is gone from the game (history keeps it, marked removed).
- **A new game** (`resetGame`) starts with an empty chat.
- **Envelopes (#333):** a neighbour message, and no other, also adds a public **whisper** to
  `public.whispers`, which every view carries: `{ id, from, to, size }`, the sender's and
  recipient's seats, a size bucket and the version it was sent at (clients fly an envelope between
  the seats). Buckets by cleaned length (`whisperSize`): `small` up to 40 characters, `medium` up
  to 160, `large` above. Never the text, its exact length or the thread. Messages to or from a
  storyteller and the spectator room add none, by day or night, so nobody can tell a player is in
  private contact with the storytellers. The newest `MAX_WHISPERS` (8) are kept; a removed seat
  takes its whispers with it (`settleWhispers`) and `resetGame` empties the list. The leak tests
  check that storyteller and spectator-room messages change nothing in anyone else's view but the
  version, that same-bucket messages look identical to everyone else, and (a property) that only a
  neighbour message adds a whisper, naming two adjacent seats.

### Voice

Who hears whom in the session's voice room (`engine/voice.ts`, #38). Everyone in the same place
hears every storyteller and player there; spectators listen only. Each view carries the
viewer's `voice`: their room `identity`, `canPublish`, `hearers` (the allow list their client
passes to LiveKit's `setTrackSubscriptionPermissions`) and `hearing` (whom to subscribe to).

- Storytellers and players are their member id. Spectators are an opaque **listener id**
  (`listener:<random>`, in `voiceListeners`, never sent to anyone as such): the host assigns one
  with `assignListener` when the spectator joins voice. A move, leaving the game or a role
  change **retires** it (owner null; still allowed where it was), so the next one is new and an
  id never follows anyone between places. Retired ids are dropped only by `pruneListeners`, a
  `system` command the host sends on a timer (the server every minute, on the minute) in an
  update that does nothing else (#161). So listener ids appear in one update and vanish in
  another, never both, never with a named member appearing or disappearing, and never together
  with a change in who may see a camera (whose `viewers` cover every listener id by day and the
  same place at night) (ADR 0001 section 7).
- A player's lists name only people their view already lists, plus the listener ids of
  spectators in the same place: a player can tell an unnamed listener is there, never who
  (accepted in ADR 0001 section 7). Checked by the leak test and `tests/engine/voice.test.ts`.

### Roshambo

Rock-paper-scissors between the players in two seats (#352, `slices/roshambo.ts`), for the
Psychopath ("if executed, you only die if you lose roshambo") or any house rule. The app runs the
game; it never decides a death.

- **Who:** `startRoshambo { a, b }` (storytellers; by day, no nomination open, two different
  seats with a player in each) starts one, or restarts it, replacing any other; `endRoshambo`
  cancels it or closes a finished one. Only the two players send `chooseRoshambo { choice }`.
- **Hidden until both are in:** a choice goes into `GameState.roshamboChoices`, a partition no
  view holds except the chooser's own (`GameView.roshamboChoice`): **not storytellers either**,
  so nobody can be accused of peeking. `public.roshambo.chosen` says only who has chosen. The
  second choice moves both to `public.roshambo.last` (with the round's winner) in the same update,
  so everyone sees them at once. A choice **locks on submit**: it can't be changed, so nobody
  can react to the other locking in.
- **Rounds:** a tie starts the next round (`round` + 1, `chosen` reset); a win sets `winner` and
  the panel stays until a storyteller closes it.
- **Settling** (`settleRoshambo`): nightfall, an open nomination or pick vote, or a player who
  leaves their seat, loses it, leaves the game or stops being a player ends it; `nominate` and
  `startPick` are refused while one is undecided (and `startRoshambo` during either), and
  `resetGame` ends it. The leak tests check that no view (storytellers'
  included) depends on anyone else's unrevealed choice, and that a reveal only ever comes from
  the second participant's choice, with both choices as chosen.

### Night wakes

The storyteller gives players night information on screen (#389, `slices/wakes.ts`), alongside
voice: a message of chips, and the player answers with chips.

- **Chips:** quick replies (`reply`: `gotIt`, `yes`, `no`, `good`, `evil`), numbers (0 to
  `MAX_WAKE_NUMBER`, 999), seats (`seat`; stored with the seat's name when sent, so a later move
  doesn't change what was said), characters (`character`: official, or the custom script's own;
  anything else is refused), text (cleaned as chat text, 1 to `MAX_WAKE_TEXT`, 200, characters)
  and info cards (`card`: `WAKE_CARDS`). 1 to `MAX_WAKE_CHIPS` (12) per message or answer. Answers
  take only Got it, Yes, No, seats, characters and text.
- **Commands:** `sendWake { seats, message }` (storytellers, any phase, seats with a player) gives
  each seat's player their own wake (all share the `id`, the version it was sent at, so nobody
  learns who else was woken), replacing their open one. `answerWake { id, answer }` (only that
  player, while it is open) closes it; "Got it" is an answer. `dismissWake { id }` (storytellers)
  closes the open ones unanswered, `clearWakes` empties the log.
- **The log:** `GameState.wakes` is the game's ordered wake log, one entry per woken player: its
  metadata (`WakeMeta`: `id`, the version it was sent at; `to`, `seat`, `phase`, `open`; `closedAt`, the version it was answered or closed at) and, apart, its `content`
  (`WakeContent`: `message`, `answer`), so a view can hold one without the other.
- **Privacy is absolute:** `wakeVisibility(state, viewer, wake)` is the one place that decides what
  a viewer sees of each wake (`WakeSight`): `"full"`, `"none"`, or a Wraith's part (below).
  Storytellers (the night log) and the woken player get `"full"`; another player sees a wake only
  as a Wraith; everyone else `"none"`, so nothing else in any view depends on wakes. So no command
  here changes anyone else's view (the server sends them nothing). The leak tests check this for every viewer and command
  sequence (`checkWakes`, and that a wake command changes only its players' and the storytellers'
  views).
- **Settling** (`settleWakes`): a wake closes (the log keeps it) when its player leaves the seat it
  was sent to, the game or the player role. It stays open across a phase change. The newest
  `MAX_WAKES` (200) are kept; `resetGame` empties the log.

### The Wraith

"You may choose to open your eyes at night" (#354, `slices/wraith.ts`, on top of the night wakes).

- **Enabled** by a hidden character rule (`wraith` in `characterRules.ts`, in
  `grimoire.characterRules`): on while a Wraith is in play, switchable from its token, off when it
  dies (`endsOnDeath`).
- **Its eyes:** `setWraithMode { mode }` (`closed`, `peek`, `open`) from the player in a Wraith seat,
  only at night with the rule on (`wraithMayLook`; anyone else gets the same refusal); the same mode
  again changes nothing. `GameState.wraith.modes` keeps each Wraith's switches with the version
  they happened at; `settleWraith` closes the eyes at every change of phase (a mode is per night)
  and when the member may no longer look, and forgets switches no wake in the log happened under.
- **What it sees** (`wraithSees`, asked by `wakeVisibility`): another player's night wake, by its
  eyes at each moment (`wraithModeAt`): nothing unless they weren't closed when it was sent (`id`),
  so never a wake from before it looked; then who (peek) or what too (open), and of the answer or
  close (`closedAt`) what its eyes saw then (unseen, the wake still looks open to it; the answer
  only with open eyes, and only if it saw the message). So a Wraith's view changes only while its
  eyes aren't closed.
- **Catches:** each wake `sendWake` adds that an open-eyed Wraith watches, of a player who isn't
  evil, rolls 0 to 99 against `wraith.catchChance` (percent, 7 to start; `setWraithCatchChance`,
  storytellers; a new game keeps it). The rolls come from the command's `seed`, which the server
  always replaces with its own (`server/hub/protocol.js`), so the engine stays deterministic and
  nobody can pick a roll. A caught wake carries `wraithSaw: true` in its player's and the
  storytellers' views only, never the Wraith's.
- **Settings in one place:** `WRAITH` in `engine/wraith.ts`: the starting catch chance, which wakes
  it can watch (`watches`), which roll (`catches`) and what each mode shows (`sees`).
- **Views:** `GameView.wraith` is the whole state for storytellers (modes, rolls), null for anyone
  else; `GameView.wraithMode` is the viewer's own eyes while they may look, else null. The leak
  tests check that a non-storyteller's view depends on the Wraith state only through their own
  eyes and the catches on their own wakes (`checkWraithHidden`), and that switching eyes or
  watching changes nobody else's view.

#### The Wraith in voice

The storytellers choose how the Wraith plays (#395, `setWraithStyle`, `wraith.style`): on screen
(above, the default) or in voice, listening in on their private night chats
(`engine/wraithChats.ts`). In voice:

- **Its eyes:** the same `setWraithMode`, kept in `wraith.listening`: `peek` listens in hidden,
  `open` openly (obvious), `closed` not at all. `wraith.modes` stays closed, so it sees no wakes.
  Cleared at every change of phase, and when the Wraith may no longer look or the style changes.
- **What it hears** (`peekedChats`): every night chat with a storyteller and a player it isn't in.
  Its view lists those chats whole (`asSeenAtNight` with `listening`); its own voice lists stay a
  player's like any other, so its allow list never differs for the players it hears.
- **The hidden identity:** it hears through a second voice identity, `PEEK_IDENTITY`
  (`VoiceView.peek`: whose microphones and cameras it takes). Every storyteller and player in a
  night chat with a storyteller and a player allows it, whether or not a Wraith is in play or
  listening, so allowing it says nothing. The server mints it only for a Wraith listening now
  (`mayPeek`), hidden and unable to publish, and removes it from the room the moment that stops.
- **Checks:** a storyteller's invite (`startConversation`, `inviteToConversation`) of a player into
  a night chat a Wraith listens in on makes one `WraithCheck` per player and Wraith: a good player
  rolls once against the catch chance (`WRAITH.chatRolls`; the `seed` is the server's), an evil
  player never rolls (the Wraith is always pulled in), an obvious Wraith doesn't either. Opening its
  eyes during a chat checks the players already there (`setWraithMode`'s `seed`). A check never
  changes and is never made twice, so closing and opening its eyes rolls nothing again. Only the
  storytellers see them; nothing happens by itself.
- **Pulling in** (`pullInWraith`, storytellers): the Wraith moves into the chat, a member seen
  and heard like anyone, recorded in `wraith.pulled` with the players there; once none of them is
  in it or invited, it goes back to the town square, listening as before. Only the members of the
  chat see it (other players see it in the town square, as at any night).
- **Leak tests:** `checkPeek` (who allows the hidden identity, who gets it), `checkWraithHidden`
  (the style, listening, checks and pulls), `checkNight` (the Wraith knows the chats it hears and
  nothing else), and that a storyteller's invite or a chat looks the same to every player whether
  a Wraith listens in or not.

### Timer

The storytellers' countdown (#245, `slices/phase.ts`): `setTimer { durationMs, at }`
(1 second to an hour) stores `public.timer` (`startedAt`, `durationMs`, `endsAt`), which everyone
sees; a new one replaces it, `clearTimer` cancels it, and `resetGame` clears it. The engine has no
clock, so `at` is the start time on the host's: the server overwrites whatever a client sent with
its own (`server/hub/protocol.js`), and answers every `ping` with its clock (`{ t: "pong", now }`),
from which clients work out their offset to it. Everyone then counts down to the same `endsAt`,
whatever their own clock says, after a reload too. Nothing clears the timer at zero: clients show
"Time's up" for a few seconds after `endsAt` (`src/game/timer.ts`), then nothing.

### Pick votes

One "pick a player with a countdown" mechanism (#355, #358, `slices/picks.ts`) for the
**Boomdandy**'s pointing vote and the **Fiddler**'s pick-a-winner vote. `public.pick` is
`{ kind, candidates, picks, remaining }`; only the wording (the app's `src/game/picks.ts`)
differs between the kinds.

- **Starting:** `startPick { kind, contenders? }` (storytellers, by day, with no nomination open).
  The Boomdandy's candidates are the living seats then; the Fiddler's are its two `contenders`
  (two different seats, in seating order). Sending it again starts over: the picks clear and the
  countdown is back at 10. `public.picksRun` records each kind started this game (the app shows
  the Fiddler "used"); `resetGame` empties it. `nominate` is refused while a pick vote is open.
- **Picking:** `pick { seat, target }` by the player in `seat`, living or dead; `target` must be
  a candidate, or null for nobody. Storytellers and spectators don't pick. Picks are public and
  live, as pointing at the table is: nothing about them is secret.
- **Countdown:** `startPick` returns a `pickClock` effect; the host sends `tickPick` (as
  `system`) a second later, once per number, `remaining` going 10 down to 1, then 0: the picks
  lock (`pick` is refused). A tick with nothing counting down is ignored.
- **Result:** `pickTally(pick)` gives every candidate's count, the highest, the most picked
  (`top`) and whether it's a tie. The engine never acts on it: the storyteller marks the death
  or declares the winner, then closes it with `endPick` (which also cancels a running one).
- **Settling** (`settlePick`, run by `apply` after every command): nightfall ends it; a removed
  seat stops being a candidate or a picker; a seat left empty picks nobody; with no candidate
  left it ends.

### Voting rules

- **Ghost votes:** a player can't vote for a dead seat that has used its ghost vote, unless the
  nominee has a public `travellerRole` (an exile). Storytellers can set any seat's vote.
- **Spending ghost votes (#361):** `endNomination` that records an execution vote sets
  `ghostVoteUsed` on every dead seat whose counted vote was 1 or 2 (`ghostVotesSpent` in
  `votes.ts`), in the same command. An exile, a nomination closed unrecorded, a vote that never
  counted (its seat not locked when an early end was recorded) and a hand raised then lowered
  spend nothing. The storyteller restores a token by hand (`setGhostVoteUsed`). The spent token
  is public at once, as a physical token is: it shows that a dead player voted, nothing more.
  While votes are secret (#356) the seat goes in `grimoire.secretGhostVotes`, and players and
  spectators see its token unspent (its own player excepted) until the phase changes (the leak
  tests check this). **Exemptions** go in
  `spendsGhostVote(state, seat)`, the one place that says whether a seat votes with a ghost vote:
  an exempt dead seat neither spends nor is refused for a spent token (a Banshee killed by the
  Demon, #351; the Voudon's rules, #350). It reads the whole state, since an exemption can hang
  on a hidden character, so clients can't evaluate it in general; public exemptions are also in
  `ghostVoteExempt(state, seat)`, which views answer too.
- **The Voudon's rules (#350):** while the `voudon` character rule is on (on by default while a
  living Voudon is in play; it switches off when the Voudon dies, and the storytellers switch it
  from the Voudon's token), an execution vote is the Voudon's and the dead's alone: a ballot of 1
  or 2 for any other living seat is refused, storytellers included (`barredByVoudon`), and
  `settleRules` lowers such ballots to 0 when the rules start mid-vote or a voter comes back to
  life. The dead don't spend ghost votes (`spendsGhostVote`), and `majority` is 1, so the record
  needs just one vote and the most votes today takes the block. Exiles are unaffected.
- **Two votes (#359):** a ballot of 2 needs `seatVoteWeight(state, seat) === 2` (`votes.ts`),
  which combines every source of a second vote, each tracked on its own so removing one never
  clobbers another: the storyteller's per-seat `hasTwoVotes` (`setTwoVotes`; turning
  `settings.twoVotesEnabled` off clears them all) and the God of Ug's **Ug hat**
  (`public.ugHat`, set with `setUgHat { seat | null }` by a storyteller, public by design). Giving
  the hat turns `twoVotesEnabled` on; turning it off leaves the hat's vote alone. A seat that
  loses its last second vote has a ballot of 2 lowered to 1 (`dropSecondVote`). The hat comes off
  by itself when the God of Ug leaves play or its wearer's seat goes (`settleUgHat`, run after
  every command), and on `resetGame`/`clearRoles`/`importGame`. New two-vote sources add their
  case to `seatVoteWeight`.
- **The Banshee (#351, `slices/banshee.ts`):** a storyteller says the Demon killed a seat's
  Banshee with `setBansheeKilled { seat, killed: true, announce? }`: the seat goes into
  `public.bansheeKilled`, is marked dead with its ghost vote unspent, and `twoVotesEnabled` turns
  on. Such a seat votes twice (`seatVoteWeight`) and votes dead on every nomination without
  spending a ghost vote (`ghostVoteExempt`); `setGhostVoteUsed` refuses to spend it, and the
  invariants check it never is. `announce` sets `public.bansheeAnnounced { version }`, which
  clients toast. `killed: false` undoes it (second vote, exemption and announcement; the death
  stays). The seat is public only from that command, which the ability says everyone learns:
  nothing public is derived from a Banshee in the grimoire (leak tests in `banshee.test.ts`).
  It goes with its seat (`settleBanshees`) and on `resetGame`/`clearRoles`/`importGame`.
- **Hands are votes (#291):** while a nomination is open, `raiseHand { seat, raised }` is that
  seat's vote, under the same rules and permissions as `vote`: up is 1 (a two-vote seat that
  already voted 2 keeps 2), down is 0, and a locked or ghost vote can't change. (Clients step a
  two-vote seat's [Space] / Raise Hand through 0, 1, 2 with `vote` instead: `nextHandVote`, #351.) The ballot is the
  only record: the public `handRaised` stays down for the whole nomination (`nominate` lowers
  every seat's hand, so a hand raised before can't vote), and clients show a seat's hand from
  the ballots their view holds (`seatHandRaised` in `src/game/helpers.ts`), so a secret vote
  stays secret. Outside a nomination a hand is a plain public signal. `lowerHands` never changes
  ballots; storytellers' own hands (`raiseStorytellerHand`, #277) never vote.
- **History:** `endNomination { at?, record? }` closes the nomination. By default it is recorded
  only if the vote ran to the end (every seat locked), as in the old app; `record: true` or
  `false` overrides that. `at` is the host's timestamp (the engine never reads the clock) and is
  stored on the `VoteRecord`.
- **The block (#297):** derived, not stored. `dayBlocks(records)` and `todaysBlock(state)` in
  `votes.ts` replay a day's records (`VoteRecord.day` is the phase number, so each night starts a
  new day): a nominee goes on the block with at least the record's `majority` (half the living,
  rounded up, when the vote ended; 1 under the Voudon's rules; never less than 1 vote) and strictly more votes than anyone else that day; tying the
  highest count takes everyone off; exiles and records without a `day` (saved before #67) don't
  count. `blockNeeds(state, block)` adds what the next nominee needs to tie or go on the block,
  from the living now (`blockStatus` does both from the history). Players have no vote history,
  so every view carries `GameView.block` (`{ onBlock, highest, tied }`), computed by `view()` for
  each viewer: totals only, never ballots or voters, and `null` for a player or spectator after
  a secret execution vote today, whose total they never see. Computed per view rather than
  stored, so it can't drift from the history (cleared, imported, a new day).

### Revealing the grimoire

The end of the game (#242, `slices/endgame.ts`), driven by the storyteller's Reveal Grimoire
screen:

1. `endGame { winner }` records who won (public, and the `gameEnded` effect for history) and
   **clears every player's notebook**: their guessed tokens and notes make way for the real
   characters. Nothing is revealed yet.
2. `revealSeat { seat }` (storyteller, only once the game has ended, on a seat with a character)
   shows that seat's character and alignment to everyone, in `public.revealedRoles`. Nothing else
   of the grimoire (reminders, bluffs, other seats) leaves it.
3. `revealGrimoire` (Reveal All) shows the whole grimoire to everyone, as before (never the vote
   history), and every character in `public.revealedRoles`.

`public.revealedRoles` is a public partition of its own, not a filtered grimoire: `settleReveals`
keeps it equal to the grimoire's entries for exactly the revealed seats (every seat once the
grimoire is revealed), so a changed character shows its new value, and a seat that is gone or has
no character any more drops out. `resetGame` and `importGame` empty it. The leak tests check
that a non-storyteller's view holds no character outside it (and their own `told`), and that only
a storyteller's `revealSeat` (that seat) or `revealGrimoire` ever adds a seat to it.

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
and the vote history are kept, except that notebook guesses about a seat that is gone, or now
has a different occupant, are forgotten; the nomination must be closed, the marked seat is cleared, and the
grimoire is hidden again (`revealed: false`). `nextId` moves past the imported seat ids.

Tests mirror the slices: `tests/engine/<slice>.test.ts` (behaviour), `tests/engine/matrix/<slice>.ts`
(permission matrix rows) and `tests/engine/arbitraries/<slice>.ts` (leak and fuzz test generators,
aggregated in `arbitraries/index.ts`). `core.test.ts`, `permissions.test.ts`, `leaks.test.ts`,
`validate.test.ts` (every command's valid and invalid payloads) and `fuzz.test.ts` (hostile
commands must never throw or break `checkInvariants`) hold the generic tests. Random ids rarely hit
a live invite or join request, so `arbitraries/conversations.ts` also has **guided steps** that pick
their target from the current state; the leak tests mix them in (`stepArb`) and check that the
search really reaches conversations, spectators listening in and night. The leak tests also check
that **no other spectator's id appears anywhere** in a non-storyteller's view, as a key or a value.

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

If the command adds state, add what must always hold of it to `engine/invariants.ts`, and its default to `engine/normalize.ts` so saved games still load.

You don't touch `types.ts`'s `Command` union, `slices/index.ts`, `permissions.ts`, `apply.ts`,
`permissions.test.ts`, `leaks.test.ts` or `fuzz.test.ts`. You may still need `types.ts` and
`state.ts` if the command adds new state, and `view.ts` if that state needs a new audience.

A new slice (rare) also needs an entry in `Command` in `types.ts`, in `slices/index.ts`, and in
the aggregators in `permissions.test.ts` and `tests/engine/arbitraries/index.ts`.

Run `npm run typecheck` and `npx vitest run tests/engine`.
