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
- **Location model.** Each member is in exactly **one** conversation at a time: the town square
  or one private conversation. You hear only the people in the same conversation, like stepping
  away to whisper in person. It's simple to explain and to enforce, and moving doesn't require
  reconnecting the media connection.
- **Video later** is the same model: camera tracks follow the same subscriptions.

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

1. **Night:** at night, should everyone except the ST be forced out of the town square and into
   1:1s with the ST? A "night lockdown" switch is cheap in this model.
2. **Who can start conversations?** Any player? Only during the day? Can the ST pull anyone in?
   Can someone refuse an invite?
3. **Does the ST hear everything?** In person the ST can't overhear whispers. Default: no.
4. **Spectators:** should non-seated viewers hear the town square (listen-only tokens)?
5. **Dead players:** muted in the town square, or free to talk? Groups vary, so probably an ST
   setting.

## Validation plan (spike before committing)

1. LiveKit on Fargate with a single UDP port and a public IP: 3 browsers on different networks
   connect, including one through TURN/TLS on 443.
2. Check `UpdateSubscriptions` with `canSubscribe: false`: a modified client cannot subscribe to a
   track the server didn't grant.
3. Measure how long a conversation move takes to become audible (target under 500 ms).
4. If (1) fails, repeat on the EC2 launch type with host networking.

## References

- [LiveKit Room service API: `UpdateSubscriptions`, admin subscribe without `canSubscribe`](https://docs.livekit.io/reference/other/roomservice-api/)
- [LiveKit self-hosting: ports and firewall](https://docs.livekit.io/transport/self-hosting/ports-firewall/)
- [LiveKit self-hosting: deployment (TLS termination, TURN)](https://docs.livekit.io/transport/self-hosting/deployment/)
- [LiveKit: subscribing to tracks](https://docs.livekit.io/transport/media/subscribe/)
