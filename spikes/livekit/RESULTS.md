# LiveKit voice spike: results (#38)

Answers the questions in ADR 0001's "Validation plan" against a real LiveKit
server with real WebRTC clients. Run on 2026-12-16 on macOS (Apple silicon),
Docker Desktop, everything on localhost.

**Verdict:** the ADR's core mechanism doesn't work. LiveKit refuses *every*
subscription for a participant whose token has `canSubscribe: false`,
including subscriptions made by the server with `UpdateSubscriptions`.
Hidden spectators work as the ADR says. Keep one room per session, but give
tokens `canSubscribe: true` and enforce privacy with the **publisher's track
permissions**, which the control plane sets through each client. That design
passed every check, and a move took **p50 171 ms, p95 177 ms** to become
audible. Details and the proposed ADR change are below.

## Versions

| Component                | Version                                                          |
| ------------------------ | ---------------------------------------------------------------- |
| LiveKit server           | `livekit/livekit-server:v1.14.1` (Docker, config `livekit.yaml`) |
| `livekit-server-sdk`     | 2.20.2 (`@livekit/protocol` 1.56.0)                              |
| `livekit-client`         | 2.24.1 (browser UMD bundle)                                      |
| Chromium                 | 160.0.8195.19 headless (Playwright 1.66.0)                       |
| Node                     | 25.8.1                                                           |

## How it was tested

- `docker-compose.yml` runs LiveKit with an API key and secret, ports 7880
  (signalling and API), 7881/tcp (ICE over TCP) and 7882/udp (single UDP
  port), and `--node-ip 127.0.0.1`.
- **Clients:** headless Chromium through Playwright. Each participant has its
  own browser context running `page.html`, which uses `livekit-client`.
  - Why not `@livekit/rtc-node`: a browser is the client we'll ship, and a
    page can also act as a *modified* client by calling SDK internals.
  - **Surprise:** Chromium's fake microphone (`getUserMedia` with
    `--use-fake-device-for-media-stream`) never resolves for audio on this
    machine. Video works. This happened with Chromium 141 and 160, headless
    shell and new headless, inside and outside the sandbox. So each page
    publishes a 440 Hz Web Audio oscillator as its microphone track
    (`Track.Source.Microphone`). The WebRTC path is the same.
- **"Audible"** means the receiver's `inbound-rtp` stats show
  `audioLevel > 0.01`, polled every 5 ms. All times are wall-clock times on
  one machine, from the moment the harness issued the change.
- **Raw signalling:** Playwright records every WebSocket frame each client
  receives. The harness decodes them with `SignalResponse.fromBinary` and
  also searches the raw bytes for the spectator's identity and sid.
- **Scripts:**
  - `adr-design.mjs` tests the ADR as written.
  - `alternatives.mjs` tests the replacement designs and runs the 20-move
    latency test.
  - `tcp-fallback.mjs` tests what happens when UDP is blocked.
  - `npm run spike:voice` runs all three (`run.sh`) and stops the
    container. It isn't in CI.
- Raw numbers and per-client event logs are in `results/`.

The five players: alice, bob and carol are in the square; dave and erin
whisper. A move takes carol from the square to the whisper, or back.

## Q1: server-controlled subscriptions with `canSubscribe: false`

**Doesn't work.** `adr-design.mjs` scored 4/6 checks; the two failures are
the core of the design.

| Check                                                                         | Result                                                       |
| ----------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Nobody is subscribed before the server acts                                   | PASS                                                         |
| `UpdateSubscriptions` subscribes a `canSubscribe: false` participant          | **FAIL**: 5 calls returned 200, nobody subscribed, no audio  |
| A modified client can't subscribe itself (`setSubscribed(true)`, raw `UpdateSubscription`) | PASS (nothing can subscribe at all)             |
| The server can unsubscribe again                                              | not testable: nothing was ever subscribed                    |

- **Why:** in LiveKit server v1.14.1, `pkg/rtc/subscriptionmanager.go:867`
  rejects every subscription with `ErrNoSubscribePermission` when the
  participant lacks `canSubscribe`. It doesn't matter who asked. The
  subscription stays wanted and the reconcile loop keeps retrying it ("may
  change any moment"): the server log shows `executing subscribe` 319 times
  in one run. v1.5.0 has the same check.
- **No server-side override:** turning `canSubscribe` on at runtime
  (`UpdateParticipant`) makes the pending subscriptions apply. But it also
  applies everything the client asked for itself. alice immediately heard
  bob and carol (the server's grants) **and dave and erin**: her earlier
  `setSubscribed(true)` attack had been queued. So the server can't grant
  just the tracks it chose.
- **`MoveParticipant`** (which would allow one room per conversation without
  the client reconnecting) returns `not implemented` on self-hosted LiveKit.
  It is LiveKit Cloud only.

## Q2: hidden spectators (`hidden: true`, `canPublish: false`)

**Works, except that the spectator can't listen** under the ADR grant: that
is the Q1 problem again. With `canSubscribe: true` (designs P and PS below),
all spectator checks pass.

- **Invisible to players.** All five players saw:
  - 0 `participant-connected` and 0 other events about the spectator;
  - the spectator absent from `remoteParticipants`;
  - **0 raw signalling frames** containing the spectator's identity or sid.

  The room's `numParticipants` sent to players stayed at 5 with the
  spectator connected, so the count isn't leaked. Players received only
  `join`, `update`, `roomUpdate`, `speakersChanged`, `trackPublished` and
  similar messages, all of which name players only.
- **Visible to the right people.** The spectator sees all 5 players. The
  admin `ListParticipants` includes the spectator, so the control plane can
  find them.
- **Can't publish.**
  - The SDK refuses: `PublishTrackError: insufficient permissions`.
  - With the SDK's own check bypassed (a modified client), the server
    refuses: `no permission to publish track` in the server log, and the
    client times out.
  - The server reports 0 tracks for the spectator, and no player got a
    `track-published` event.
- **Can listen** (designs P and PS). The spectator heard alice, bob and
  carol. Subscribing them revealed nothing: 0 frames naming the spectator
  reached the publishers.
  - **Caveat:** the publishers' *clients* must be told the spectator's
    identity, to put it in their allow lists. Use an opaque per-session id
    (the spike used `spec-7f3a9c`). A modified client then learns that some
    hidden listener exists, and how many, but not who. The ADR wanted the
    control plane never to send spectator presence to players, so this is a
    small weakening.

## Q3: how long a conversation move takes

The ADR's design can't be measured: nothing is ever subscribed. These are 20
moves (alternating directions) for each working design, in milliseconds from
the control plane's action:

| Design                    | carol hears new group p50 / p95 | new group hears carol p50 / p95 | old group's `TrackUnsubscribed` p50 / p95 |
| ------------------------- | ------------------------------- | ------------------------------- | ----------------------------------------- |
| **P** publisher-gated     | **171 / 177**                   | 175 / 179                       | 256 / 263                                 |
| PS P + server subscribe   | 178 / 401                       | 177 / 189                       | 253 / 264                                 |
| R room per conversation   | 222 / 234                       | 284 / 328                       | 127 / 136                                 |

Notes:

- All three meet the 500 ms target on localhost. Real networks add the
  client↔server round trips: about 1 RTT for P, and several for R, which
  reconnects.
- **Time to first subscription** in P: p50 58 ms. The remaining ~110 ms is
  RTP start and the jitter buffer filling.
- **PS is bimodal.** 6 of 20 moves were about 200 ms slower. The publisher's
  `setTrackSubscriptionPermissions` is fire-and-forget, so the server's
  subscribe sometimes lands first, fails with `ErrNoTrackPermission`, and the
  reconcile loop retries about 200 ms later. Awaiting the clients' calls
  first doesn't help. A run with both sent in parallel looked the same: p95
  378 ms.
- The "old group" column is when the client's `TrackUnsubscribed` event
  fired, which waits for SDP renegotiation. The SFU may stop forwarding
  earlier, so treat it as an upper bound.

## Q4: one room per session vs one room per conversation

**Keep one room per session.**

- **Room per conversation (R)** isolates conversations properly while the
  token is the only way in, and it was fast enough. But it has a hole:
  - On every connect, LiveKit sends a **refresh token with a 10-minute TTL**
    for that room. After carol was moved out of the whisper and removed
    from its room, she rejoined the whisper with her last refresh token and
    **heard dave and erin again** (check FAILED).
  - An expired token is refused, but only after LiveKit's 60 s
    clock-skew leeway.
  - Closing the hole needs extra machinery:
    - a `participant_joined` webhook that kicks anyone the control plane
      didn't place, which leaves a short leak window; or
    - a fresh room name every time someone leaves a conversation, which
      forces the remaining members to reconnect.
  - Each move is also a full reconnect: a new token, ICE and DTLS, and
    publishing again. That costs several RTTs on real networks.
  - Without `MoveParticipant` (Cloud only), the client has to do the
    switching itself.
- **One room, publisher-gated (P)**: the SFU enforces the
  publisher's per-identity permissions. A modified listener calling
  `setSubscribed(true)` or sending a raw `UpdateSubscription` for a track it
  isn't allowed gets nothing (check PASSED). A move is one message per
  affected publisher, with no reconnect.

## Q5: notes for ECS

- **Ports:**
  - 7880/tcp: signalling (WebSocket) and the RoomService API. This can sit
    behind the ALB with TLS.
  - 7882/udp: media, single-port mode. Every participant shared this one
    port.
  - 7881/tcp: ICE over TCP.

  7881 and 7882 must reach the task directly (public IP or NLB), not
  through the ALB.
- **The advertised address matters.** Behind Docker's NAT the server had to
  be told which IP to put in its ICE candidates (`--node-ip`). On ECS this
  is `use_external_ip: true`, or `node_ip` set to the task's public IP.
- **TCP fallback works.** `tcp-fallback.mjs` with UDP blackholed (the server
  still advertises 7882/udp, which now leads nowhere):

  | Path                  | First join | Second join | Join → both hear each other |
  | --------------------- | ---------- | ----------- | --------------------------- |
  | UDP (normal)          | 364 ms     | 175 ms      | 331 ms                      |
  | TCP 7881 (UDP blocked)| 599 ms     | 368 ms      | 515 ms                      |

  Both clients selected `tcp 127.0.0.1:7881`. Expect TCP media to degrade
  more under packet loss (head-of-line blocking). `simulateScenario("force-tcp")`
  was not reliable in the harness, so blocking UDP is the better test.
- **Not tested here:** TURN/TLS on 443. It needs a real domain and
  certificate, so it belongs in the Fargate part of the validation plan.
- LiveKit logs `UDP receive buffer is too small` (it suggests 5 MB). Fargate
  can't raise `net.core.rmem_max`. This probably doesn't matter at ~20 audio
  tracks, but it argues for the EC2 launch type if load grows.
- Refresh tokens: LiveKit sends clients a fresh token on connect and
  periodically after that, each valid for 10 minutes. Plan around this: a
  token can't be revoked by letting it expire quickly.

## Surprises

1. `canSubscribe: false` blocks admin `UpdateSubscriptions`. The ADR (and
   the docs page it cites) assumed the opposite. This was the main reason
   for the spike, and it changes the design.
2. Server-side subscriptions are *desired state*. LiveKit remembers requests
   it refused and applies them as soon as permission appears, including the
   client's own requests.
3. `MoveParticipant` and `ForwardParticipant` are LiveKit Cloud only.
4. Refresh tokens (10-minute TTL) let a removed participant rejoin a room.
5. Chromium's fake audio capture hangs on macOS ARM headless.
6. In `livekit-client`, `setSubscribed(true)` on a disallowed track first
   reports the subscription permission as `allowed` locally. The SFU then
   never subscribes it. Don't trust client-side status for privacy tests.

## Recommendation

**Proceed with LiveKit and one room per session, but change how privacy is
enforced** (ADR 0001 §6):

1. **Tokens.**
   - Players and storytellers: `canSubscribe: true`, `canPublish: true`
     (microphone only), `canPublishData: false`,
     `canUpdateOwnMetadata: false`.
   - Spectators: `hidden: true`, `canPublish: false`, `canSubscribe: true`,
     and an opaque per-session identity.
2. **The control plane decides who hears whom** as planned. When anything
   changes, it sends each affected client its *allow list*
   (`allowLists(hearing)` in `server/voice`). The client calls
   `setTrackSubscriptionPermissions(false, list)`:
   - **before publishing**, so there's no moment when everyone can
     subscribe;
   - and again on every change.

   Clients connect with `autoSubscribe: true`. The SFU enforces the
   permissions, so a modified *listener* can't overhear anyone.
3. **Accept the residual trust.**
   - A modified *publisher* can widen its own allow list. That only leaks
     its own voice, which it could share anyway.
   - Revoking a listener depends on the *other* publishers' clients applying
     the new list. Those are the people whose privacy is at stake, so they
     have no reason to delay it. A slow or offline publisher's client fails
     open for that publisher only.
   - As a backstop, the control plane can still `UpdateSubscriptions(...,
     false)` the departing listener (`applySubscriptions`).
4. **Re-test on Fargate** with the validation plan's items 1 and 5 (real
   networks, TURN/TLS on 443) before committing to the launch type.

`server/voice/` implemented this during the spike (now `spikes/livekit/controlPlane.js`;
the server mints tokens in `server/voice/` and the engine computes allow lists in
`engine/voice.ts`):

- `mintToken`: the grants above.
- `allowLists`: inverts "who hears whom" into per-publisher allow lists.
- `applySubscriptions`: the `UpdateSubscriptions` diff, now optional.
- `hearingFromConversations`: builds "who hears whom" from conversations.
