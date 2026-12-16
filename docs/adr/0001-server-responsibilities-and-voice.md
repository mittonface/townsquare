# ADR 0001: What the server is responsible for, and how voice fits in

- **Status:** Proposed
- **Date:** 2026-12-16
- **Related:** #38 (voice/video epic), #1, #3, #18, #20, #21, #23, #36

## Context

Today the WebSocket server is a **dumb relay**. It forwards every message to everyone in a
channel and knows nothing about who is allowed to send what (#1). The storyteller's (ST's)
browser is the single source of truth for the game: seats, roles, votes and night state. The
host has no secret (#3). Players are addressed by seat index (#18).

We want to add voice chat, with video later, and run everything ourselves on **AWS ECS**. The
product needs these kinds of conversation:

- **Town square:** everyone hears everyone.
- **Storyteller ↔ one player:** e.g. night actions and private information.
- **Player ↔ player** during the day.
- **Small groups:** three or more players huddling.
- **Spectators** who can listen to anything without players knowing.

The detailed product rules are in [Conversation rules](#conversation-rules) below.

In a social deduction game, **who can hear whom is a security property**. Listening in on a
whisper is cheating, so the rules must be enforced by something the players' browsers don't
control. The current architecture has nowhere to put that enforcement.

## Decision

Split responsibilities three ways.

```mermaid
flowchart LR
  subgraph Browser
    ST[Storyteller client<br/>owns game state]
    P[Player clients]
  end
  subgraph "Game server (ECS service)"
    CP[Control plane<br/>identity, sessions, seats,<br/>presence, conversations,<br/>message permissions]
  end
  subgraph "Media server (ECS service)"
    LK[LiveKit SFU<br/>one room per session]
  end
  ST <-- "game messages (validated, relayed)" --> CP
  P <-- "game messages (validated, relayed)" --> CP
  CP -- "mint tokens, set subscriptions<br/>(server API)" --> LK
  LK -- webhooks --> CP
  ST <-- "audio (WebRTC)" --> LK
  P <-- "audio (WebRTC)" --> LK
```

### 1. The storyteller's browser keeps owning the *game*

Roles, reminders, night order, nominations and votes stay in the ST's client, as today. The
server never needs to understand Blood on the Clocktower rules. Secret roles keep travelling as
direct messages, and the server never stores them.

*Why not a fully server-authoritative game?* It would mean rewriting most of the store on the
server and keeping two copies of the game logic. None of the voice features need it. We can
revisit it if we ever want features like spectator replays or the ST handing over mid-game.

### 2. The game server becomes a stateful *control plane*

Beyond relaying, the server owns:

| Responsibility | Today | After |
| --- | --- | --- |
| Identity | Player secret hash (no host secret) | Player **and host** secrets, verified at connect (#3) |
| Sender identity | None | Every relayed message is stamped `from` (#1) |
| Message permissions | None | A protocol table says who may send each type: host→all, player→host, peer→peer (#20) |
| Sessions & presence | Channel = list of sockets | Session registry: host, members, connection state, reconnect grace period |
| Seats | ST's browser, by index | Stable seat ids. The ST publishes the seat list; the server records which player id holds which seat (#18) |
| Conversations | n/a | Where each member currently "is", and who is allowed in each conversation |
| Media access | n/a | Mints LiveKit tokens; decides who hears whom |

State is **in memory in one task** to start. Sessions are short-lived, and the ST's browser can
always re-send the game state after a server restart. Moving to Redis is a later step that is
only needed for more than one game-server task.

### 3. Voice runs on a LiveKit media server (SFU), with the control plane enforcing who hears whom

- **SFU, not peer-to-peer mesh.** With up to about 20 players plus the ST, a mesh means each
  client uploads to every other client. A media server (SFU) means one upload per client.
  LiveKit is open source, self-hostable, has a JS client SDK, and includes a TURN relay.
- **One LiveKit room per session.** Tokens are minted by the control plane with
  `canPublish: true` (microphone only) and **`canSubscribe: false`**. No client can choose what it
  hears.
- **The control plane subscribes people.** It uses LiveKit's `UpdateSubscriptions` server API,
  which as room admin can subscribe a participant even when their token can't subscribe. When
  anyone moves between conversations, the control plane recalculates "who hears whom" and applies
  the difference. LiveKit webhooks (`participant_joined`, `track_published`) tell it about new
  tracks, e.g. after a reconnect.
- **Location model.** Each person is in exactly **one** conversation at a time: the town square
  or one private conversation. You hear only the people in the same conversation, like stepping
  away to whisper in person. It's simple to explain and to enforce, and moving doesn't require
  reconnecting the media connection.
- **Spectators** get tokens with `canPublish: false` and LiveKit's **`hidden: true`** grant, so
  they don't appear in the room's participant list for anyone. The control plane never sends
  spectator presence to players. Spectators are subscribed like any other listener in their
  current conversation.
- **Video later** is the same model: camera tracks follow the same subscriptions.

### Conversation rules

Decided on 2026-12-16. The control plane enforces all of these; clients only display them.

| Rule | Decision |
| --- | --- |
| Town square | Always open, day **and night**. Everyone who isn't in a private conversation is here. |
| Starting a private conversation (day) | **Anyone** (player or storyteller) can start one with anyone else. The invitee must **accept** before being moved. |
| Joining an existing conversation (2+ players) | A player sends a **join request**. **Any one current member** can approve it. |
| Storyteller | Can **enter any private conversation at any time without a request**, and is visible to its members when they do. |
| Night | The town square stays open. The **only** private conversations allowed are ones the **storyteller** starts with one or more players. Players accept the invite. Players can't start private conversations or send join requests at night. |
| Nightfall | Player-only conversations end when night starts, and their members return to the town square. Conversations that include the storyteller continue. *(Follows from the night rule; confirm in review.)* |
| Dead players | Exactly the same conversation abilities as living players. |
| Visibility | Players can see every private conversation and who is in it, so they can request to join. |
| Spectators | Hear the town square by default and can **jump into any conversation** without a request. They are **listen-only and can never be heard by players**: their token has no publish permission. **Players are never told** a spectator is present. |
| Spectator oversight | The **storyteller sees every spectator and which conversation they are in**. There is no admission gate: Blood on the Clocktower is a trust-based game, and the storyteller can remove a spectator they don't recognise. |

Implications for the control plane:
- Conversations have an id, a member list, and pending join requests. The server keeps them in
  memory with the session.
- Players receive the conversations they are in, plus only as much about others as the UI needs
  (proposed: that a conversation exists and its visible members, so players can request to join).
- Players receive the full list of private conversations and their members, **excluding
  spectators**. Spectators are filtered out of every message sent to players.
- The storyteller additionally receives the spectator list and each spectator's location, and can
  remove a spectator.
- The control plane rejects disallowed actions server-side, e.g. a player starting a conversation
  at night or a spectator publishing audio. A modified client can't bypass the rules.

### 4. Deployment on ECS

- **Game server:** an ECS service behind an **ALB** (WebSocket support, TLS via ACM). This
  replaces the hard-coded Let's Encrypt paths (#23). It runs as one task, because its state is in
  memory, and has a `/healthz` endpoint for the target group. Its 30s ping is within the ALB's 60s
  idle timeout.
- **LiveKit:** a separate ECS service. WebRTC media must reach the task directly over UDP, which
  load balancers handle badly:
  - Signalling (TCP 7880) goes behind the ALB with TLS.
  - Media uses LiveKit's **single UDP port** mode (7882) plus TCP fallback (7881), on a task with
    a **public IP**, with `use_external_ip: true`.
  - **TURN over TLS on 443** gets its own hostname and certificate, for players on restrictive
    networks.
  - Fargate only supports `awsvpc` networking (no host networking). If single-port media on
    Fargate proves unreliable, fall back to the **EC2 launch type with host networking**, which is
    the setup LiveKit documents most.
  - One LiveKit node is plenty for voice at this scale. Multiple nodes need Redis.

## Consequences

**Positive**
- Whisper privacy is enforced by the server, not by trusting browsers.
- The server still knows nothing about game rules, so game features stay client-side and fast to
  build.
- It fixes #1, #3 and #18 as part of the same work.
- The design suits voice first and adds video without redesign.

**Negative / costs**
- The game server becomes stateful. A restart drops sessions; clients reconnect and the ST
  re-sends state. This needs tests (#33 already has the harness).
- Two services and a TURN hostname to run on ECS, plus AWS costs for an always-on LiveKit task.
- LiveKit is a third-party dependency, though it's open source and self-hosted.

## Open questions

All product questions were resolved on 2026-12-16 (see [Conversation rules](#conversation-rules)).
Still to do:
- Confirm the **nightfall** behaviour above.
- Run the validation spike below before committing to Fargate.

## Validation plan (spike before committing)

1. LiveKit on Fargate with a single UDP port and a public IP: 3 browsers on different networks
   connect, including one through TURN/TLS on 443.
2. Check `UpdateSubscriptions` with `canSubscribe: false`: a modified client cannot subscribe to a
   track the server didn't grant.
3. Check that a `hidden: true` spectator is absent from other clients' participant lists and room
   events, including from a modified client inspecting raw signalling, and that a spectator token
   cannot publish audio.
4. Measure how long a conversation move takes to become audible (target under 500 ms).
5. If (1) fails, repeat on the EC2 launch type with host networking.

## References

- [LiveKit Room service API: `UpdateSubscriptions`, admin subscribe without `canSubscribe`](https://docs.livekit.io/reference/other/roomservice-api/)
- [LiveKit self-hosting: ports and firewall](https://docs.livekit.io/transport/self-hosting/ports-firewall/)
- [LiveKit self-hosting: deployment (TLS termination, TURN)](https://docs.livekit.io/transport/self-hosting/deployment/)
- [LiveKit: subscribing to tracks](https://docs.livekit.io/transport/media/subscribe/)
- [LiveKit tokens & grants: `hidden`](https://docs.livekit.io/frontends/reference/tokens-grants/)
