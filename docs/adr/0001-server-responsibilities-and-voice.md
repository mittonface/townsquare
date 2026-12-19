# ADR 0001: Server-authoritative game state, storytellers, and voice

- **Status:** Accepted (2026-12-16). Supersedes the earlier "storyteller's browser owns the game"
  version of this ADR. The ECS/Fargate deployment detail is pending the validation spike.
- **Revised 2026-12-16 after the voice spike (#94):** §6 now enforces privacy with the
  publisher's track permissions instead of server-controlled subscriptions, which LiveKit
  doesn't support. See [the spike results](../../spikes/livekit/RESULTS.md).
- **Date:** 2026-12-16
- **Related:** #38 (voice/video epic), #1, #3, #18, #20, #21, #23, #36

## Context

Today the WebSocket server is a **dumb relay**. It forwards every message to everyone in a
channel and knows nothing about who is allowed to send what (#1). The storyteller's browser is
the **only copy** of the game: seats, roles, reminders, votes and night state. The host has no
secret (#3), and players are addressed by seat index (#18).

That breaks in ways we can't build voice on top of:
- **A storyteller network drop unseats every player.** The client reconnects through the same
  `connect()` path used to start a new game, which clears every seat claim, and then broadcasts
  the empty seating. (Reproduced with the socket test harness.)
- Refreshing, switching devices, or the storyteller's device dying loses or disrupts the game.
- **Two storytellers** (a common setup) would need two grimoires kept in sync.
- On ECS, tasks are replaced on every deploy, so server restarts are routine, not rare.

We also want voice chat (video later) on **AWS ECS**, with private conversations whose privacy is
a security property: overhearing a whisper is cheating.

## Decision

The game server **owns the game state** and enforces permissions and visibility. A **shared,
pure game engine** holds the state model and commands. It runs on the server for live games and
in the browser for the offline grimoire. The server does **not** automate Blood on the Clocktower
rules: the storyteller still decides everything, and the engine only records state.

```mermaid
flowchart LR
  subgraph Browser
    ST[Storyteller clients<br/>1 or more, equal control]
    P[Player clients]
    S[Spectator clients]
  end
  subgraph "Game server (ECS service)"
    E[Game engine<br/>apply + view]
    CP[Sessions, identity, presence,<br/>conversations, vote clock]
    DB[(Durable store<br/>DynamoDB / Redis)]
  end
  subgraph "Media server (ECS service)"
    LK[LiveKit SFU<br/>one room per session]
  end
  ST -- commands --> CP
  P -- commands --> CP
  CP --> E
  S -- commands --> CP
  E -- "filtered view" --> ST
  E -- "filtered view" --> P
  E -- "filtered view" --> S
  CP <--> DB
  CP -- "tokens, allow lists" --> LK
  LK -- webhooks --> CP
  ST <-- audio --> LK
  P <-- audio --> LK
  S -- "listen only" --> LK
```

### 1. A shared game engine; the server is authoritative for live games

- **Engine:** a pure TypeScript module shared by client and server:
  - `apply(state, actor, command) → { state, effects }` checks permissions and applies the change.
  - `view(state, viewer) → the state this viewer is entitled to`.

  Both are plain functions, so they are easy to test exhaustively.
- **Clients send commands** (`assignRole`, `addReminder`, `sendCharacters`, `nominate`, `vote`,
  `claimSeat`, `startConversation`, …) and get back their filtered view. At about 20 players, a
  full view per change is a few KB, so we start with full views and optimise later. The
  storyteller UI updates instantly for interactions like drag and drop while the server confirms.
- **What the server decides:** permissions, visibility, seats, phase (day/night, which the chat
  rules depend on), nominations, and the **vote clock, locking and counting**, so votes can't be
  spoofed and every client sees the same count.
- **What stays in the client:** rendering, the night order sheet, jinx hints, reminder
  suggestions, art, and parsing an uploaded script, which is then sent to the engine as data.
- **Offline grimoire:** with no live session, the same engine runs in the browser, so local play
  keeps working with no server. Hosting a game uploads the local state to the server.
- This **replaces** the old message protocol. #20 becomes "the command list", and most of
  `socket.js` is deleted rather than refactored (#21).

### 2. State is split into private partitions with fixed audiences

Visibility is decided by **which partitions a viewer gets**, not by filtering fields out of one
big object. Each partition is a separate object, so forgetting to filter a new field can't leak
it to the wrong viewer.

| Partition | Contents | Who sees it |
| --- | --- | --- |
| **Public** | Script, seats (name, pronouns of empty seats, alive/dead, ghost vote, hand raised), Travellers' characters, Fabled/Loric in play, phase, nominations, votes, vote history (if allowed), conversations | Everyone (spectators are filtered out of what players see) |
| **Storyteller grimoire** | Every seat's character and alignment, reminders, bluffs, storyteller notes, night progress | **Storytellers only**, until a storyteller **reveals the grimoire** at the end of the game; then everyone, read-only |
| **Told to player X** | The character X was given, and anything else a storyteller explicitly sent X | X and storytellers |
| **Player X's notebook** | X's own grimoire: guesses, tokens and notes about other players | **Only X, not even storytellers** |
| **Local UI** | Zoom, open panels, art preferences | Never leaves the device |

Rules that follow:
- **What a player is told is never derived automatically from the grimoire.** "Send characters"
  copies each player's character from the grimoire into their *told* partition, and a
  storyteller can override it per player. That's needed anyway for characters like the Drunk,
  Lunatic and Marionette, whose players are told something else. As a result, changes in the
  grimoire can't leak to players.
- **Player notebooks are encrypted in the browser** with a key only that player's devices hold.
  The server stores only ciphertext and **syncs it across the player's devices** (the key travels
  with the "move to another device" link). The server can't read it, and a server bug can't leak
  it. *Superseded by [ADR 0002](0002-accounts-and-identity.md): notebooks are stored plainly and
  protected by `view()` access control, so the server can read them.*
- **Grimoire reveal** is an explicit storyteller command at the end of the game. Starting a new
  game resets it.

### 3. Storytellers: equal control, promotion by request

- A session can have **several storytellers with identical permissions**.
- A storyteller can select **any current player or spectator and send a request to promote
  them**. If they accept, they become a storyteller. A promoted player **leaves their seat**, which
  stays in place empty so the storytellers can reassign or remove it. Promoting spectators covers a
  co-storyteller who isn't playing, and moving a storyteller to another device.
- Storytellers can **remove each other** (and step down themselves). A removed storyteller becomes
  a spectator.
- Storytellers coordinate privately using **ordinary private conversations** between storytellers
  (allowed day and night).
- **No storytellers left:** the session never ends because of this, so people can keep hanging
  out and chatting after a game. If no storyteller has been connected for longer than the grace
  period, **anyone in the session can claim the storyteller role**. Everyone is told who claimed
  it, and a player who claims it leaves their seat, the same as a promotion.

### 4. Continuity: disconnects, refreshes, device switches, deploys

> **Superseded in part by [ADR 0002](0002-accounts-and-identity.md):** identity is a player
> account (email and password), not a per-browser secret; logging in on another device replaces
> the "move to another device" link; the durable store is Postgres, not DynamoDB or Redis.

- **Identity is a credential, not a device.** Players and storytellers hold a secret (#3 adds one
  for storytellers). Reconnecting with it restores your role in the session; seats are never
  touched by reconnects.
- **Grace period:** sessions, seats, conversations and the voice room survive disconnects. If
  every storyteller disconnects, players see "Storyteller reconnecting…" and can keep chatting.
  The grace period is long enough (minutes, not seconds) that an ordinary network drop never
  opens the storyteller role to claims.
- **Expiry:** a session with nobody connected is deleted after a TTL (e.g. 24 hours). *Amended
  (#145):* it closes after 10 minutes with nobody at all connected (`SESSION_TTL`), never in the
  server's startup grace; its name then answers "session ended" (server/README.md, "Closing
  empty sessions").
- **Durable store:** the engine state is saved to DynamoDB (with a TTL) or Redis after each
  change, so ECS deploys and restarts don't lose games. The server holds state in memory for
  speed, and a restart reloads it from the store.
- **Switching device:** a "move to another device" link or QR code carries your credential (and,
  for players, your notebook key) to the new device. Storytellers can alternatively promote a
  spectator on the new device.

### 5. The control plane: identity, sessions and presence

> **Superseded in part by [ADR 0002](0002-accounts-and-identity.md):** the identity row below
> is now an account login (an httpOnly session cookie), and a member id is an account id.

Alongside the engine, the server owns:

| Responsibility | Today | After |
| --- | --- | --- |
| Identity | Player secret hash (no host secret) | Player **and storyteller** secrets, verified at connect (#3) |
| Sender identity | None | Every command is attributed to an authenticated actor (#1) |
| Permissions | None | Checked by the engine for every command, per role (storyteller / player / spectator) |
| Sessions & presence | Channel = list of sockets | Session registry with a grace period, persisted |
| Seats | Storyteller's browser, by index | Stable seat ids in engine state (#18) |
| Conversations | n/a | Engine state: where each person currently "is", invites and join requests |
| Media access | n/a | Mints LiveKit tokens; decides who hears whom |

### 6. Voice runs on a LiveKit media server (SFU), with the speaker's permissions deciding who hears whom

- **SFU, not peer-to-peer mesh.** With up to about 20 players plus the ST, a mesh means each
  client uploads to every other client. A media server (SFU) means one upload per client.
  LiveKit is open source, self-hostable, has a JS client SDK, and includes a TURN relay.
- **One LiveKit room per session.** Tokens are minted by the control plane with
  `canPublish: true` (microphone only), `canPublishData: false` and **`canSubscribe: true`**.
- **Privacy is enforced on the publisher's side.** The control plane works out "who hears whom"
  and sends each client its **allow list**: the people who may hear *its* tracks. The client
  applies it with `setTrackSubscriptionPermissions(false, allowList)` **before it publishes**, so
  there is no moment when everyone can subscribe, and again on every change. **LiveKit enforces
  those permissions on the server**: a modified listener that calls `setSubscribed(true)` or
  sends a raw subscribe for a track it isn't allowed gets nothing.
- **Listeners auto-subscribe** to whatever they are allowed. The server's `UpdateSubscriptions`
  (`applySubscriptions`) is an optional backstop that unsubscribes a departing listener.
- **Trust model.** Privacy depends on the *speaker's* client being unmodified. A modified
  speaker can widen its own allow list, which only exposes its own voice. Revoking a listener
  relies on the other speakers' clients applying the new list, and those are the people whose
  privacy is at stake. A slow or offline client fails open for its own voice only.
- **Location model.** Each person is in exactly **one** conversation at a time: the town square
  or one private conversation. You hear only the people in the same conversation, like stepping
  away to whisper in person. It's simple to explain and to enforce, and moving doesn't require
  reconnecting the media connection. A move took **171 ms p50 and 177 ms p95** to become audible
  (one message per affected speaker, no reconnect).
- **Spectators** get tokens with `canPublish: false`, `canSubscribe: true` and LiveKit's
  **`hidden: true`** grant, with an opaque per-session identity. No player's client receives an
  event or signalling frame naming them. They are subscribed like any other listener, which
  means they must appear in the speakers' allow lists (see the spectator rule in §7).
- **Video** (#129) is the same model with its own audience per track: each publisher's
  permissions list `allowedTrackSids` per identity (its hearers get the microphone, its
  viewers the camera), so one publisher's microphone and camera reach different people.
  Cameras aren't scoped like audio: by day everyone sees every camera; at night only the
  members of a storyteller's private conversation see each other. Who may publish a camera
  at all is enforced by the **server**, through the LiveKit grant (camera source granted or
  removed with `UpdateParticipant` as the game changes, with the `track_published` webhook
  and the sweep as backstops), so a modified client can't stay visible at night or after a
  storyteller turned its camera off.

**Rejected: server-controlled subscriptions.** The original design gave tokens
`canSubscribe: false` and had the control plane subscribe people with `UpdateSubscriptions`. In
LiveKit 1.14.1 a participant without `canSubscribe` can't have *any* subscription, including the
server's own: the calls return 200 and nothing happens. Granting `canSubscribe` later also applies
the client's queued self-subscriptions, so an eavesdropper heard a whisper.

**Rejected: one room per conversation.** Moves need a full reconnect (`MoveParticipant` is
LiveKit Cloud only), and the 10-minute refresh token let a removed participant rejoin the room
and hear a whisper.

### 7. Conversation rules

Decided on 2026-12-16. The control plane enforces all of these; clients only display them.

| Rule | Decision |
| --- | --- |
| Town square | Always open, day **and night**. Everyone who isn't in a private conversation is here. |
| Starting a private conversation (day) | **Anyone** (player or storyteller) can start one with anyone else. The invitee must **accept** before being moved. |
| Joining an existing conversation (2+ players) | A player sends a **join request**. **Any one current member** can approve it. |
| Storytellers | Can **enter any private conversation at any time without a request**, and are visible to its members when they do. Storytellers can hold private conversations with each other, day or night. |
| Night | The town square stays open. The **only** private conversations allowed are ones a **storyteller** starts (with players or with other storytellers). Players accept the invite. Players can't start private conversations or send join requests at night. |
| Nightfall | Player-only conversations end when night starts, and their members return to the town square. Conversations that include the storyteller continue. |
| Last one left | When everyone else leaves a private conversation, whoever is left **stays in it** until they leave; it ends only when nobody is in it (#188, decided 2026-12-17). Nightfall still ends player-only conversations. At night this also keeps players' moves hidden (#164): a storyteller left alone still shows as busy, so nobody can tell their companion left until the storyteller leaves too. |
| Dead players | Exactly the same conversation abilities as living players. |
| Visibility | By day, players can see every private conversation and who is in it, so they can request to join. **At night they can't see who the storytellers are talking to** (#164, decided 2026-12-17): a conversation a player isn't in shows only the storytellers in it ("the storyteller is busy"), and the players in it, or waiting for a storyteller, look to them as if they were in the town square, in every part of what they receive (conversation list, voice and camera lists). From daybreak a conversation still going shows everyone in it again. |
| Spectators | Hear the town square by default and can **jump into any conversation** without a request. They are **listen-only and can never be heard by players**: their token has no publish permission. They are **never shown to players in the app; their presence may be inferable from network traffic** (accepted 2026-12-16, below). |
| Spectator oversight | The **storyteller sees every spectator and which conversation they are in**. There is no admission gate: Blood on the Clocktower is a trust-based game, and the storyteller can remove a spectator they don't recognise. |

**Accepted leak.** To let a spectator listen, speakers' allow lists must include them, so a player
inspecting their own browser could infer that an unnamed listener is permitted. Players never learn
*who*, and this is a trust-based game, so we accept it.

To keep listener ids from being linked to anyone (#38 review), a spectator gets a random listener id
only when they join voice, a new one every time they move, and a role change to or from spectator
ends that person's voice until they join again by hand. A retired id disappears only in an update of
its own (`pruneListeners`, which the server sends on a timer), so ids never appear and disappear in
the same update, and never as a named member appears or disappears or as the scope of the camera
lists changes (#161). **Also accepted: timing correlation.** A player who
watches their allow list can still notice a listener appear shortly after someone stepped down, or
disappear shortly after a spectator was promoted, and guess they are the same person. Nothing in the
data links them; the delay is the person's own.

**Accepted: what the media server and your ears tell you at night.** The app never shows a player
who is with a storyteller at night, but LiveKit tells every client in the room who is speaking and
who publishes a camera, and a player's microphone refuses those it doesn't allow. So a modified
client can still notice that someone it can't hear is talking, or showing a camera, at night, and
anyone can notice that a player in the town square stopped answering. Hiding that would need a
voice room per place, which section 6 rejected. The app only shows someone speaking when it
actually receives their microphone.

**Removal is enforced by the server task holding the session.** Whoever is in a voice room must be a
member's current identity with a live socket; the task that holds the session checks LiveKit's
`participant_joined` webhook and sweeps its rooms. Tasks ignore rooms they don't hold and do nothing
for 2 minutes after starting, so a deploy or restart never ends anyone's voice. This assumes **one
server task per session**. Scaling to several tasks per session needs sticky routing (sockets and
webhooks to the task that holds the session) or presence in shared state.

Implications for the control plane:
- Conversations are part of the engine state: an id, a member list, pending invites and join
  requests.
- Players receive the full list of private conversations and their members, **excluding
  spectators**, and at night excluding the players in conversations they aren't in (#164).
  Spectators are filtered out of every message sent to players.
- Storytellers additionally receive the spectator list and each spectator's location, and can
  remove a spectator.
- The control plane rejects disallowed actions server-side, e.g. a player starting a conversation
  at night. LiveKit rejects a spectator publishing audio. A modified client can't bypass the
  rules, except that it can expose its own voice (§6).

### 8. Deployment on ECS

- **Game server:** an ECS service behind an **ALB** (WebSocket support, TLS via ACM). This
  replaces the hard-coded Let's Encrypt paths (#23). It starts as one task, with the durable
  store making restarts and deploys safe. Running several tasks later needs session-affinity
  routing or Redis pub/sub. It has a `/healthz` endpoint for the target group. Its 30s ping is within the ALB's 60s
  idle timeout.
- **LiveKit:** a separate ECS service. WebRTC media must reach the task directly over UDP, which
  load balancers handle badly:
  - Signalling (TCP 7880) goes behind the ALB with TLS.
  - Media uses LiveKit's **single UDP port** mode (7882) plus TCP fallback (7881), on a task with
    a **public IP**. LiveKit must be told the external IP to advertise (`--node-ip`, or
    `use_external_ip: true`). The spike showed this works, and that TCP fallback works when UDP
    is blocked (515 ms vs 331 ms to first audio).
  - **TURN over TLS on 443** gets its own hostname and certificate, for players on restrictive
    networks.
  - Fargate only supports `awsvpc` networking (no host networking). If single-port media on
    Fargate proves unreliable, fall back to the **EC2 launch type with host networking**, which is
    the setup LiveKit documents most.
  - One LiveKit node is plenty for voice at this scale. Multiple nodes need Redis.

## Consequences

**Positive**
- Storyteller disconnects, refreshes, device switches and server deploys no longer break games,
  which fixes the seat-wipe bug by design.
- Co-storytellers work without syncing grimoires, and their edits are applied in order by the
  server.
- Votes and visibility are enforced by the server, not by trusting browsers (#1, #3, #18 are
  fixed by design). Whisper privacy is enforced by LiveKit using each speaker's permissions.
- Visibility uses separate partitions (notebooks are no longer encrypted; see ADR 0002), so leaks
  need a deliberate mistake rather than a missed field.
- The engine is pure and shared, so it is the most testable part of the system, and the offline
  grimoire keeps working.

**Negative / costs**
- The largest refactor on the roadmap: Vuex game state becomes engine state plus a small local UI
  store. TypeScript is introduced for the shared engine.
- Storyteller actions take a server round trip (about 50–100 ms), mitigated by instant local
  updates for interactions like drag and drop.
- More infrastructure: a durable store, two ECS services, a TURN hostname, and an always-on
  LiveKit task.
- A lost notebook key means a player's notes can't be recovered. That's the intended trade-off
  for privacy. *Superseded by ADR 0002: no notebook key exists.*
- **Voice trust model:** whisper privacy depends on the speaker's client being unmodified, and a
  hidden spectator's presence may be inferable from network traffic. Both are accepted for a
  trust-based game.
- Claiming the storyteller role mid-game reveals the whole grimoire to the claimer. This is
  accepted as a trust-based trade-off: it only becomes possible after every storyteller has been
  gone past the grace period, and everyone is told who claimed it.

## Migration plan

Each step ships on its own:
1. **Engine, running locally:** build the shared engine (state, commands, partitions, `view`) and
   point the offline grimoire at it, replacing the Vuex game mutations. Existing store tests are
   ported to it.
2. **Server-authoritative live games:** the server hosts the engine; clients send commands and
   render their views. Persist the state, add credentials, the grace period and promotion.
3. **Remove the old protocol** (`socket.js` relay messages).
4. **Conversations and voice** on top of the engine state.

## Open questions

All product questions were resolved on 2026-12-16. Still to do: validate Fargate networking
(item 1 below) before committing to it.

## Validation plan (spike before committing)

Items 2–4 ran in the spike (LiveKit 1.14.1, localhost): see
[`spikes/livekit/RESULTS.md`](../../spikes/livekit/RESULTS.md).

1. **Open.** LiveKit on Fargate with a single UDP port, a public IP and `--node-ip`: 3 browsers on
   different networks connect, including one through TURN/TLS on 443 (untested so far).
2. **Done, design changed.** `canSubscribe: false` blocks `UpdateSubscriptions` too, so it can't
   be used. Publisher-side allow lists passed: a modified listener can't subscribe to a track it
   wasn't allowed.
3. **Done.** A `hidden: true` spectator is absent from players' participant lists, room events
   and raw signalling, and can't publish. A spectator must be in allow lists to listen, so
   its presence may be inferable (accepted).
4. **Done.** Moves take 171 ms p50 and 177 ms p95 to become audible (target under 500 ms).
5. If (1) fails, repeat on the EC2 launch type with host networking.

## References

- [LiveKit Room service API: `UpdateSubscriptions`](https://docs.livekit.io/reference/other/roomservice-api/)
- [LiveKit self-hosting: ports and firewall](https://docs.livekit.io/transport/self-hosting/ports-firewall/)
- [LiveKit self-hosting: deployment (TLS termination, TURN)](https://docs.livekit.io/transport/self-hosting/deployment/)
- [LiveKit: subscribing to tracks](https://docs.livekit.io/transport/media/subscribe/)
- [LiveKit tokens & grants: `hidden`](https://docs.livekit.io/frontends/reference/tokens-grants/)
