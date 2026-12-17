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

## Video (#129)

Run on 2026-12-17 with the same versions and machine as above (Apple M3
Max; Docker Desktop VM with 14 vCPUs, arm64). LiveKit v1.14.1 ran on ports
17880-17882 (`docker-compose.video.yml`, `livekit.video.yaml`,
`log_level: info`). Each page publishes Chromium's fake camera (which works,
unlike fake audio) and the Web Audio tone.

- **Scripts:** `video.mjs` (permissions and backstop) and `video-load.mjs`
  (load), with `video-harness.mjs` and `video-page.html`. The commands to run
  them are at the top of each script.
- **Raw logs:** `results/video*.log` and `results/video*.json`.

**Gotcha:** livekit-client 2.24 uses `singlePeerConnection` by default. A
client sends and receives on the "publisher" peer connection, and
`pcManager.subscriber` is undefined, so read stats from both.

### V1: per-track permissions work, and new tracks start hidden

alice called `setTrackSubscriptionPermissions(false, [{participantIdentity,
allowAll: false, allowedTrackSids: [...]}])`. Every subscriber was also a
modified client: it called `setSubscribed(true)` on every publication and
sent a raw `UpdateSubscription` for every track SID. The evidence is the
`inbound-rtp` bytes each subscriber received over 3 s.

| Check | Result |
| ----- | ------ |
| `allowAll: false, allowedTrackSids: []` lets nobody subscribe, listed or not | PASS: 0 bytes to anyone |
| Each attacking subscriber gets only what alice allowed: bob the mic, carol the camera, dave both, erin nothing | PASS: bob 37 kB audio, 0 video; carol 0 audio, 214 kB video; dave both; erin nothing |
| A camera published *after* permissions that name only the mic SID is hidden from everyone, even under attack | PASS: 0 video bytes to all four |

- **SIDs exist only after publishing.** The pattern:
  1. Before publishing, set the list with `allowedTrackSids: []` (or the
     SIDs you already have).
  2. Publish and read `pub.trackSid`.
  3. Send the list again with the new SID.

  The new track stays invisible until step 3. This fails closed, which is
  exactly "the camera starts hidden", and granting it costs one more
  permission message.
- **A republished camera gets a new SID.** After the backstop below, for
  example, the allow lists have to be rebuilt.
- **Latency:** 10 grant/revoke cycles of carol's camera, on localhost.

  | Event | p50 | p95 |
  | ----- | --- | --- |
  | grant → `TrackSubscribed` | 51 ms | 61 ms |
  | grant → first decoded frame | 109 ms | 129 ms |
  | revoke → video packets stop | 210 ms | 222 ms |
  | revoke → `TrackUnsubscribed` | 245 ms | 251 ms |
  | (for comparison: mic grant → audible) | 170 ms | |

- **The first frame is always the 320 px layer.** The SFU starts on the
  lowest simulcast layer and moves up to 960 px within about a second.

### V2: for the night backstop, use `updateParticipant`, not `mutePublishedTrack`

**(a) `mutePublishedTrack(room, identity, cameraSid, true)` is only a
request.**

- An honest client mutes the camera (`TrackMuted` locally, 0 video bytes
  forwarded). It can call `pub.unmute()` straight away, and the viewer gets
  video again.
- A modified client that ignores the request keeps sending, and **the SFU
  keeps forwarding**: the viewer received 178 kB of video in 2 s.
- The API call returned `muted: true`, but 500 ms later `getParticipant`
  showed the track as `muted: false`. The server only passes the request
  on; the publisher's own mute state decides.

**(b) `updateParticipant(room, identity, {permission: {...}})` with
`canPublishSources: [MICROPHONE]` is enforced by the server.**

| Check | Result |
| ----- | ------ |
| The camera is unpublished at once | API call 6 ms; viewer's `TrackUnpublished` at +6 ms; the server lists only the mic |
| The client is told | `ParticipantPermissionsChanged`, then `LocalTrackUnpublished` at +7 ms; the SDK stops the camera |
| The mic survives | Same SID, still flowing. The largest gap between audio packets was 61 ms, against 62 ms with nothing changing (stats polled every 10 ms), so no gap |
| The honest SDK tries to republish the camera | Refused: `PublishTrackError: insufficient permissions` |
| A modified client (SDK check bypassed) tries to republish | Refused by the server: the publish times out, the server still lists only the mic, and the viewer gets 0 video |
| The server restores `[MICROPHONE, CAMERA]` | The client republishes (with a new SID); the viewer's first frame arrives 644 ms after the restore call |

- **Pitfall: always send the whole permission.**
  - `livekit-server-sdk` 2.20.2 builds `new ParticipantPermission(permission)`,
    and the server replaces the participant's whole permission with it.
    Fields left out become `false`.
  - Sending only `{canPublishSources: [MICROPHONE]}` set `canPublish: false`
    and `canSubscribe: false`. The server unpublished **the mic as well**,
    and the player could no longer hear anyone.
  - Always send `{canPublish: true, canSubscribe: true, canPublishData:
    false, canPublishSources: [...]}`, plus `hidden` and any other fields,
    matching the token.
- **Signature:** `updateParticipant(room, identity, options)`, with
  `options = {metadata?, permission?, name?, attributes?}`. The older
  positional form `(room, identity, metadata, permission, name)` still
  works.
- **Not tested: reconnects.** A reconnect or token refresh brings back the
  *token's* grant, which may include the camera at night. Either mint
  tokens per phase, or re-apply the permission on `participant_joined`.

### V3: load with 15 cameras, everyone seeing everyone

`video-load.mjs` puts 15 participants in one room, spread over 3 headless
Chromium instances, one browser context each.

- **Each publishes:** the tone, and a fake camera at h540: 960×540 at about
  20 fps, VP8 simulcast with the SDK's default 320 px and 640 px layers.
  Measured upload: 1.05 Mbps per client.
- **Each subscribes** to the other 14: 210 video and 210 audio
  subscriptions, with `adaptiveStream` off.
- **Measurement:** 60 s per phase, after 10 s to settle. "CPU" is the
  container's cgroup CPU time divided by wall time, in M3 Max cores. The
  network figures are the container's eth0.

| Phase | LiveKit CPU | rx | tx | rx pkt/s | tx pkt/s | Video down per client |
| ----- | ----------- | -- | -- | -------- | -------- | --------------------- |
| Audio only (15 tones, nobody silent) | 0.49 cores | 2.0 Mbps | 26.7 Mbps | 817 | 10,562 | – |
| **All high** (every tile at 960 px, the default with `adaptiveStream` off) | **1.01 cores** | 18.1 Mbps | **120.7 Mbps** | 3,094 | 21,768 | 5.8 Mbps |
| **All low** (`setVideoQuality(LOW)`, 320 px) | **0.71 cores** | 15.4 Mbps | **57.1 Mbps** | 2,830 | 15,064 | 1.8 Mbps |
| All low, dynacast on | 0.69 cores | 4.9 Mbps | 60.3 Mbps | 1,481 | 15,289 | 2.0 Mbps |

- **The browsers weren't the bottleneck.** Every client decoded every
  camera, at 253 to 269 frames/s (14 × about 19). No encoder reported a
  quality limitation. Chromium used 3 to 7 cores in total.
- **`docker stats` samples** agreed: 68-134 % in the high phase, 68-77 % in
  the low phase.
- **Cost of video alone** (each phase minus audio only):
  - all high: +0.52 cores, +94 Mbps;
  - all low: +0.22 cores, +30 Mbps.
- **Dynacast** cut ingress by two thirds, because publishers pause the
  layers nobody watches, but it didn't reduce CPU. CPU tracks outgoing
  packets.
- **The audio phase is a worst case:** 15 continuous tones, each about
  100 kbps on the wire and never silent. Real speech has DTX (silence
  suppression) and few people talking at once, so it costs a fraction of
  this.
- **Excluded:** the "all high" phase with dynacast on was unstable.
  Chromium hit 9 cores and receivers were spread over all three layers. It
  is in the log but not in the table.
- **Caveat:** other agents' work was running on the same machine (load
  average 11-28).

**Does a t4g.small cope?**

- A t4g.small has 2 Graviton2 vCPUs. It is burstable, with a **20 %
  baseline per vCPU, so 0.4 vCPU sustained**.
- Terraform sets no `credit_specification`, so it runs in *unlimited* mode.
  Above the baseline it isn't throttled; it pays about USD 0.04 per
  vCPU-hour of surplus instead.
- An M3 Max core is roughly 2-3× a Graviton2 core, so the table scales the
  measurements by 2-3×.

| Scenario (15 players) | M3 cores | ≈ Graviton2 vCPUs | On a t4g.small (2 vCPUs) |
| --------------------- | -------- | ----------------- | ------------------------ |
| All low, with realistic speech (about 1/5 of the tone phase) | ~0.32 | 0.65-1.0 | Fits; 1.5-2.5× the baseline (surplus credits, cents per hour) |
| All low, with worst-case audio | 0.71 | 1.4-2.1 | At or over the limit |
| All high (every tile at 960 px) | 1.01 | 2.0-3.0 | **Doesn't fit** |

- **A t4g.small copes only under two conditions,** and even then it has no
  headroom for audio peaks or TURN relaying:
  - The client defaults to the low layer for a grid of 15 small tiles
    (`adaptiveStream: true` with small video elements, or
    `setVideoQuality(LOW)`), and asks for the high layer only for one
    enlarged tile.
  - `dynacast` is on.
- **Proposal:** `livekit_instance_type = "c7g.large"` when video ships.
  - It has 2 Graviton3 vCPUs, isn't burstable, and is about 25-30 % faster
    per core.
  - It costs about USD 0.07/hour, against 0.018 for the t4g.small. The
    instance only runs during games, so the difference is small.
- **Keep the low-layer default either way:** "all high" needs about 2-2.5
  Graviton3 vCPUs.
- **Before committing:** confirm with one run on real EC2 (validation plan
  item 5).

**Bandwidth costs more than the instance.** Instance bandwidth (up to
5 Gbps burst) is no problem, but AWS charges USD 0.09/GB for egress:

| Scenario | Egress | Data per hour | Cost per hour |
| -------- | ------ | ------------- | ------------- |
| All high | 121 Mbps | 54 GB | ~USD 4.9 |
| All low | ~30 Mbps of video, plus speech | ~15-20 GB | ~USD 1.5 |

The low-layer default matters as much for cost as for CPU.

### Video recommendation

1. **Privacy: per-track allow lists.**
   - Hearers get `{allowAll: false, allowedTrackSids: [micSid]}`.
   - Viewers get the camera SID.
   - Send the list before publishing, and again whenever a new SID
     appears, so new tracks start hidden.
2. **Night backstop: `updateParticipant`.**
   - At night, everyone except storytellers gets the full permission with
     `canPublishSources: [MICROPHONE]`. At dawn, it goes back to
     `[MICROPHONE, CAMERA]`.
   - It unpublishes cameras in under 10 ms, keeps the mic with no gap, and
     refuses republishing, even from a modified client.
   - `mutePublishedTrack` is not a backstop: a modified client keeps being
     forwarded.
3. **Client defaults:** the low layer for the grid, `dynacast: true`, and
   the high layer only on demand.
4. **Instance:** c7g.large when video ships. A t4g.small only covers a
   low-layer grid, with nothing to spare.
