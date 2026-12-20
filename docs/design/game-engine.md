# Design: the shared game engine (migration step 1)

- **Status:** Accepted (2026-12-16)
- **Implements:** [ADR 0001](../adr/0001-server-responsibilities-and-voice.md), sections 1–4
- **Replaces:** #20 (protocol), most of #21 (socket split), #22 (pure store)

## Goal

One pure module that holds the game state, applies commands with permission checks, and produces
a filtered view per viewer. In step 1 it runs **only in the browser**, replacing the Vuex game
mutations, with no network change. Step 2 moves the same code onto the server for live games.

**Non-goals:**
- No rules automation. Character abilities, win conditions and jinx effects stay the
  storyteller's call.
- No new features in step 1. Behaviour should match today's app, verified by the existing tests.

## Module layout

```
engine/                  pure TypeScript, no Vue, no DOM, no I/O (see engine/README.md)
  types.ts               state, partitions, views, Command (from the slices' unions), effects
  state.ts               createGame() and read-only queries
  core.ts                what slices are built from: Slice, Rule, Handler, reject, helpers
  slices/                one file per area: its commands, who may issue each, and its handlers
  permissions.ts         who may issue each command (a table merged from the slices)
  apply.ts               apply(state, actor, command) -> { state, effects } | rejection
  view.ts                view(state, viewer) -> GameView
  votes.ts               vote order maths
  reference/, scripts.ts step 1 item 3: roles, editions, jinxes, night sheet, script parsing
src/                     Vue app: renders a GameView, sends commands
server/                  step 2: hosts the engine for live sessions
```

## State shape

**Guiding rule:** the **public** partition contains exactly what today's `gs` message already
sends to players. Everything else the storyteller has is **grimoire**. That keeps today's
visibility as the baseline, so this refactor neither hides nor reveals anything new by accident.

```ts
type SeatId = string;    // stable, never an array index (#18)
type MemberId = string;  // the authenticated account's id (ADR 0002)
type RoleId = string;
type ConversationId = string;

interface GameState {
  version: number;                        // +1 per applied command
  nextId: number;                         // deterministic ids for seats and requests
  gameNumber: number;                     // 1 for the first game; resetGame starts the next
  members: Record<MemberId, Member>;      // storytellers, players, spectators
  public: PublicState;
  ballots: Ballots;                       // votes, with their own visibility rule
  grimoire: Grimoire;                     // storytellers only, until revealed
  told: Record<MemberId, ToldInfo>;       // what each player has been told
  shownGrimoires: Record<MemberId, ShownGrimoire>; // the Grimoire shown to one player (#353)
  notebooks: Record<MemberId, Notebook>;  // ciphertext on the server, plaintext locally
  requests: Request[];                    // promotions
  conversations: Conversations;           // who is talking with whom; never holds a spectator
  spectatorLocations: Record<MemberId, ConversationId>; // storytellers only
  roomOccupants: Record<MemberId, RoomId>; // public rooms (#125); players see only players
  voiceListeners: { id: string; member: MemberId | null; at: PlaceId | null }[];
                                          // spectators' opaque voice ids, and retired ones (#161); never sent
  chat: Record<ChatThreadId, ChatThread>; // text chat (#112); whole threads per viewer
  wakes: Wake[];                          // night wakes (#389): the storytellers' night log
  wraith: WraithState;                    // the Wraith (#354, #395): style, eyes, catch chance, rolls, chat checks, pulls
}

interface Conversations {                 // absent from every list: in the town square
  byId: Record<ConversationId, { id; members: MemberId[]; createdBy: MemberId | null }>;
  invites: { id; conversation; from: MemberId; to: MemberId }[];
  joinRequests: { id; conversation; from: MemberId }[];
}

interface Member {
  id: MemberId;                           // the account id in live games
  kind: "storyteller" | "player" | "spectator";
  name: string;
  connected: boolean;
  avatar?: { src: string; still: string }; // the account's avatar (#150); never a spectator's to players
}

interface PublicState {
  script: Script;                         // edition/meta and custom role definitions
  seats: SeatId[];                        // seating order
  seatsById: Record<SeatId, Seat>;
  npcs: RoleId[];                         // Fabled and Loric in play
  phase: { time: "day" | "night"; number: number };
  nomination: Nomination | null;
  markedSeat: SeatId | null;              // on the block
  result: { winner: "good" | "evil" } | null; // set by endGame; public
  timer: { startedAt; durationMs; endsAt } | null; // storytellers' countdown (#245), server clock
  settings: {
    secretVote: boolean;                  // today: !isVoteWatchingAllowed (Organ Grinder); with the Organ Grinder's hidden rule: votesSecret (#356)
    twoVotesEnabled: boolean;
  };
  cameras: { off: boolean; blocked: MemberId[] }; // storyteller camera switches (#129)
  storytellerHands: MemberId[];           // storytellers with their own hand up (#277); never a vote
  claimsOpen?: boolean;                   // the storyteller role is open to claims
  storytellerNotice?: { kind; member; name; version } | null; // who last became a storyteller
}

interface Seat {
  id: SeatId;
  label: string;                          // optional storyteller note; the shown name is the occupant's member name (seatDisplayName)
  pronouns: string;
  occupant: MemberId | null;              // today: player.id + player.connected
  isDead: boolean;
  ghostVoteUsed: boolean;                 // today: isVoteless
  hasTwoVotes: boolean;
  handRaised: boolean;
  travellerRole: RoleId | null;           // Travellers are public
}

interface Nomination {
  nominator: SeatId;
  nominee: SeatId;
  inProgress: boolean;
  lockedUpTo: number;                     // today: lockedVote
  speedMs: number;
}

interface Ballots {
  votes: Record<SeatId, 0 | 1 | 2>;       // current nomination only
}

interface Grimoire {
  roles: Record<SeatId, { roleId: RoleId; alignment: 0 | 1 | 2 }>;
  reminders: Record<SeatId, Reminder[]>;
  bluffs: [RoleId | null, RoleId | null, RoleId | null];
  nightProgress: Record<SeatId, Record<RoleId, boolean>>; // today: hasResponded
  voteHistory: VoteRecord[];              // storytellers only; players keep their own
  revealed: boolean;                      // end of game: everyone can see the grimoire
  characterRules: CharacterRules;         // hidden character rules (#356: the Organ Grinder); never public
  secretGhostVotes: SeatId[];             // vote tokens a secret vote spent today, hidden from others until nightfall (#356)
}

interface ToldInfo { roleId: RoleId | null }

interface Notebook {                      // a player's own grimoire; private by view(), not encrypted
  roles: Record<SeatId, RoleId>;
  reminders: Record<SeatId, Reminder[]>;
  notes: string;
  alignments?: Record<SeatId, Alignment>; // guesses on others' tokens
  bluffs?: RoleId[];                       // "other characters" slots (at most 3)
}
```

## Views

`view(state, viewer)` assembles **whole partitions** and never strips fields out of one:

| Partition | Storyteller | Player X | Spectator |
| --- | --- | --- | --- |
| `public` | ✔ | ✔ (spectators removed from members); while votes are secret (`votesSecret`, #356) `settings.secretVote` reads true and `markedSeat` null, and until nightfall a vote token a secret vote spent shows unspent but on X's own seat | as player |
| `ballots` | ✔ | ✔ unless votes are secret (`votesSecret`: `secretVote` or the Organ Grinder, #356); then only X's own vote | ✔ unless votes are secret |
| `grimoire` (incl. hidden character rules and secretly spent vote tokens, #356) | ✔ | only if `revealed`, without the vote history, rules or tokens | as player |
| `public.revealedRoles` (#242: characters revealed one by one at the end) | ✔ | ✔ | ✔ |
| `told[X]` | ✔ (all players) | ✔ (own only) | ✘ |
| `shownGrimoires[X]` (#353: the Spy, the Widow), as `shownGrimoire` | ✘ (no view says it's shown) | own snapshot only: characters, alignments, reminders, bluffs | ✘ |
| `notebooks[X]` | ✘ | ✔ (own only) | ✘ |
| `conversations.byId` (no spectators in it) | ✔ | ✔ by day; at night X's own, and only the storytellers of the others (#164) | ✔ |
| `conversations.invites`, `joinRequests` | ✔ | those to or from X, or to X's conversation | ✘ (never involved) |
| spectator list and `spectatorLocations` | ✔ | ✘ | own location only |
| `roomOccupants` (public rooms, #125) | ✔ | storytellers and players in rooms (spectators there are hidden) | storytellers and players in rooms, and own room |
| `voice` (derived: who may hear X, whom X hears; whether X may publish a camera, who may watch it and whose cameras X watches, #129) | own lists | own lists; spectators only as opaque listener ids; at night players in conversations X isn't in count as in the town square (#164), and cameras only within a storyteller conversation | own lists (never a camera of their own) |
| `chat` threads (#112): `public` | ✔ | ✔ | ✔ |
| `chat`: `st:X`, `dm:X:Y` | ✔ (all) | own only (a DM while the other player is still a player or storyteller) | ✘ |
| `chat`: `spectators` | ✔ | ✘ (never learns it exists) | ✔ |
| `block` (derived from the vote history, #297: who is on the block today, their count, the highest count, tied) | ✔ | ✔ totals only; `null` after a secret execution vote today, or while votes are secret (#356) | as player |
| `roshamboChoices` (#352: unrevealed roshambo choices; `public.roshambo` says only who has chosen) | ✘ (not even storytellers) | own choice only (`roshamboChoice`) | ✘ |
| `wakes` (#389: night wakes, their messages and answers; per wake as `wakeVisibility` says) | ✔ (the night log) | the wakes sent to X; as the Wraith (#354), others' night wakes as X's eyes saw them; nothing else in any view depends on them | ✘ |
| `wraith` (#354: the Wraith's eyes over time, the catch chance and rolls; #395: the style, who listens in, the chat checks and pulls) | ✔ | own eyes now only (`wraithMode`, `wraithStyle`, while X may look), `wraithSaw` on X's own caught wakes, and as a Wraith listening in, the night chats it hears (`voice.peek`, and their members) | ✘ |

`ballots` is the one place where visibility depends on game state, so it lives in its own small
partition with its own tests. **Vote history is storyteller-only** (it lives in the grimoire).
Players who want a record keep their own, e.g. in their notebook. This replaces today's
"allow vote history" setting. This fixes two current leaks: today, secret votes are only hidden in the UI while
every client receives all votes, and the vote history afterwards lists who voted.

## Commands

Every command is `{ type, ...payload }`. Each command's permission rule sits next to its handler in its slice
(`engine/slices/`), merged into one table in `permissions.ts`; the engine
rejects anything not allowed for the actor's kind. `ST` = any storyteller, `self` = a player
acting on their own seat.

| Area | Commands | Who |
| --- | --- | --- |
| Script | `loadScript`, `setEdition` | ST |
| Seats | `addSeat` (empty, unnamed), `addSeats`, `setSeatCount` (adds at the end, or removes empty seats from the end), `removeEmptySeat` (the last empty seat), `removeSeat` (an occupied one only with `unseat: true`), `moveSeat`, `swapSeats`, `randomizeSeats`, `clearSeats` | ST |
| Seat details | `setSeatLabel` | ST |
| Seat details | `setPronouns` (empty seats only, #307: an occupied seat shows its occupant's account pronouns, `seatPronouns`) | ST |
| Names | `setMemberName` | system (the host applies an account's new display name, even mid-game); nobody in the game can rename anyone |
| Pronouns | `setMemberPronouns` | system (the host applies an account's pronouns, #307, day or night); nobody in the game sets anyone's |
| Membership | `removeMember` | system (account deletion, or taking someone out of a live game): vacates the seat, removes their told info, notebook and requests |
| Seat status | `setDead`, `setGhostVoteUsed`, `setTwoVotes`, `markSeat` | ST |
| Hand | `raiseHand` (during a nomination it is the seat's vote, by the rules of `vote`, #291) | ST; self |
| Hand | `raiseStorytellerHand` (their own, shown on their tile, #277; lowered by `lowerHands` and when they stop being a storyteller) | ST (self only) |
| Membership | `claimSeat`, `leaveSeat` | player (self) |
| Grimoire | `assignRole`, `setAlignment`, `addReminder`, `removeReminder`, `setBluff`, `addNpc`, `removeNpc`, `setNightResponded`, `clearRoles`, `mockAssign` | ST |
| Telling | `sendCharacters` (copies grimoire to `told`, with per-player overrides), `tellPlayer`, `showGrimoire` / `hideGrimoire` (a snapshot of the Grimoire to the player in a seat, #353) | ST |
| Telling | `closeGrimoire` (the Grimoire they were shown) | player |
| Phase | `setPhase` | ST |
| Voting | `nominate`, `startVote`, `pauseVote`, `stopVote`, `finishVote`, `setVotingSpeed` | ST |
| Voting | `vote` | ST (any seat); self (own seat, if not yet locked) |
| Voting | `tickVote` | system (the vote clock) |
| Settings | `setSetting` | ST |
| Reveal | `revealGrimoire`, `resetGame` | ST |
| End | `endGame { winner }` | ST |
| Storytellers | `requestPromotion`, `removeStoryteller` | ST |
| Storytellers | `respondToPromotion`, `stepDown` | the member concerned |
| Storytellers | `claimStoryteller` | anyone, only after the grace period with no storyteller |
| Notebook | `saveNotebook` | player (self) |

| Conversations | `startConversation { with }` | ST; player by day |
| Conversations | `inviteToConversation { conversation, with }` | a member of it: ST; player by day |
| Conversations | `respondToInvite` | the invitee |
| Conversations | `requestToJoin` | player by day |
| Conversations | `respondToJoinRequest` | any one current member of that conversation |
| Conversations | `enterConversation` | ST (listed); spectator (never listed) |
| Conversations | `enterRoom { room }` | any member, by day (storytellers and players listed; spectators hidden, listen only) |
| Conversations | `leaveConversation` | any member (back to the town square) |

**Conversations** (step 4, ADR 0001 "Conversation rules"; details in `engine/README.md`): each
member is in the town square or one private conversation. Conversations last while anyone is in
them (#188) and, at night, need a storyteller: nightfall ends player-only conversations and
drops join requests and players' invites. `settleConversations` restores these rules after
`removeMember`, `setPhase` and storyteller changes. The partitions keep spectators out of
everything players receive: conversations list only storytellers and players, and spectators'
locations are a storyteller-only partition.

**`apply` returns effects** instead of performing side effects itself: `notify` (the
role-notification sound), `gameEnded` and
`conversationsChanged` (everyone's location, for the voice layer to recompute LiveKit
subscriptions; it reveals spectators, so like `gameEnded` it is never sent to clients). The engine
stays pure; the browser or server performs the effects.

**Ending a game.** `endGame { winner: "good" | "evil" }` (storyteller, once per game, not during a
nomination) stores `public.result` and emits `gameEnded`, which carries what the server needs to
write history: `gameNumber`, `winner`, the `script`, the `participants` (member id, name, kind,
seat and seat index, grimoire character, told character, resolved alignment, dead or alive,
win/loss) and the `votes` (`VoteRecord`s, which hold member ids, the day and display names). It
holds the grimoire, so hosts never forward it to clients. Alignment 0 resolves from the
character's team (`engine/result.ts`); Travellers must be set. The game stays playable (the
grimoire is still revealed separately). It also clears every player's notebook (#242). The
storyteller then reveals characters one seat at a time (`revealSeat`, copied into the public
`public.revealedRoles`) or all at once (`revealGrimoire`). `resetGame` clears the result and the
revealed characters, and increments `state.gameNumber`.

**Time** is never read inside the engine. The vote clock and grace period are driven by a
`system` actor issuing `tickVote` and similar commands from a timer, so tests can step time
deterministically. The storytellers' countdown (`setTimer { durationMs, at }`, #245) carries
its start time `at`, which the server overwrites with its own clock; clients count down to
`public.timer.endsAt` from their offset to the server's clock (the `now` in every `pong`).

## Local mode (step 1)

- The browser holds one `GameState` and treats the local user as the only storyteller.
- `send(command)` runs `apply` locally, and the store renders `view(state, me)`.
- **Persistence:** the whole `GameState` is saved to localStorage under a single versioned key,
  replacing `persistence.js`'s piecemeal keys and its restore guards. The fork has no users yet,
  so there's **no migration** from the old keys.
- **The Vuex store shrinks to UI state** (zoom, modals, art preferences, menu) plus the current
  view. Components dispatch commands instead of committing mutations. (As built: UI state moved
  to a Pinia store and Vuex goes entirely; see the
  [component migration guide](ui-engine-migration.md).)
- The live session keeps using today's `socket.js` in step 1. The bridge translates engine changes
  into the old messages, so live games keep working until step 2 replaces them.

## Testing

- **Ported tests:** the ~250 existing store, persistence and vote tests move onto the engine.
  Known-bug tests stay `it.fails` and are fixed where the new design fixes them (e.g. #44, #45).
- **Permission matrix:** table-driven tests covering every command × actor kind (storyteller,
  seated player, other player, spectator, system), checking allowed or rejected.
- **Leak tests (the security boundary):**
  - Property-based tests with fast-check generate random command sequences and assert that no
    player's view ever contains the grimoire (unless revealed), another player's `told`, any
    notebook other than their own, or spectators.
  - Secret-vote tests assert that a player's view contains only their own vote.
- **Determinism:** the same command sequence always produces the same state, so a
  "replay a bug report" helper comes for free.

## Prerequisite: Vite and TypeScript

**Decided:** move to Vite first (step 1 of #25, still on Vue 2.7). Then Vite, Vitest and Node
(22.18+ / 23.6+ strip TypeScript types natively) all use the same `.ts` files with no extra build
step. The engine is written in TypeScript using only erasable syntax (no enums or namespaces), so
Node can run it directly on the server.

## Plan for step 1

1. Vite migration (#25, part 1), if option 1 is chosen.
2. Engine skeleton: types, `apply`, `view`, permissions table, leak tests. No UI changes yet.
3. Port the store logic into engine commands with the existing tests (setup, grimoire, votes,
   phase).
4. Switch the app to `send(command)` and `view`, with Vuex reduced to UI state.
5. Single-key local persistence; delete `persistence.js` and the old game mutations.
6. Bridge to the old `socket.js` for live games (removed in step 2).

Each item is a reviewable PR with the existing e2e tests passing.

## Decisions from review (2026-12-16)

1. Move to Vite first, and write the engine in TypeScript.
2. Baseline: **public = what today's `gs` message sends**, so deaths, ghost votes, double votes
   and Travellers stay public.
3. **Players never see vote history**, secret or not. It's storyteller-only, and players keep
   their own records. The "allow vote history" setting is removed (#52).
