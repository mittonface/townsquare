// Video spike (#129), parts 1 and 2. Run from the project root:
//
//   docker compose -p townsquare-video-spike -f spikes/livekit/docker-compose.video.yml up -d
//   node spikes/livekit/video.mjs 2>&1 | tee spikes/livekit/results/video.log
//   docker compose -p townsquare-video-spike -f spikes/livekit/docker-compose.video.yml down
//
// (needs `npm ci` at the root and in spikes/livekit). GRANTS=10 sets how many
// times carol's camera grant is toggled for the latency numbers.
//
// Part 1, per-track permissions. alice publishes a mic and a VP8 simulcast
// camera; bob may hear her, carol may see her, dave both, erin nothing. Every
// subscriber is also a *modified* client that asks for every track
// (setSubscribed(true) and a raw UpdateSubscription). Received bytes per kind
// (inbound-rtp) are the evidence, not the SDK's own state.
//
// Part 2, night backstop. Can the server (RoomServiceClient) stop a modified
// client from staying visible? (a) mutePublishedTrack, (b) updateParticipant
// with canPublishSources: [MICROPHONE].
//
// Results: results/video.json.
import {
  startHarness,
  checker,
  sleep,
  waitFor,
  stat,
  saveResults,
  rooms,
  TrackSource,
} from "./video-harness.mjs";

const GRANTS = Number(process.env.GRANTS ?? 10);
const results = { startedAt: new Date().toISOString() };
const check = checker(results);
const h = await startHarness();

/** Bytes received per kind over `ms`, measured from inbound-rtp stats. */
async function received(clients, ms = 2500) {
  const before = await Promise.all(clients.map((c) => c.call("inbound")));
  await sleep(ms);
  const after = await Promise.all(clients.map((c) => c.call("inbound")));
  return Object.fromEntries(
    clients.map((c, i) => [
      c.identity,
      {
        audio: after[i].audio.bytes - before[i].audio.bytes,
        video: after[i].video.bytes - before[i].video.bytes,
        videoWidths: after[i].video.widths,
      },
    ]),
  );
}
const gets = (r, kind) => r[kind] > 1000; // more than stray RTCP-sized noise

async function firstEventSince(client, t0, type, sid, timeout = 10000) {
  const e = await waitFor(async () => (await client.eventsSince(t0, type)).find((x) => !sid || x.sid === sid), {
    timeout,
    what: `${client.identity}: ${type} ${sid ?? ""}`,
  });
  return e;
}

try {
  // ---------------------------------------------------------------- part 1
  console.log("\n## Part 1: per-track permissions");
  const ROOM1 = "video-perms";
  const subs = {};
  for (const id of ["bob", "carol", "dave", "erin"]) subs[id] = await h.open(id, ROOM1);
  const S = Object.values(subs);
  const alice = await h.open("alice", ROOM1);

  // Before alice publishes she knows no SIDs: allowAll false with an empty list
  const nothing = (id) => ({ participantIdentity: id, allowAll: false, allowedTrackSids: [] });
  await alice.call("setPerms", false, [nothing("bob"), nothing("dave")]);
  const micSid = await alice.call("publishMic");
  let r = await received(S, 3000);
  check("allowAll:false with allowedTrackSids:[] lets nobody subscribe (listed or not)", S.every((c) => !gets(r[c.identity], "audio")), r);

  // allow bob and dave the mic
  let t0 = Date.now();
  await alice.call("setPerms", false, [
    { participantIdentity: "bob", allowAll: false, allowedTrackSids: [micSid] },
    { participantIdentity: "dave", allowAll: false, allowedTrackSids: [micSid] },
  ]);
  const micGrant = {};
  for (const id of ["bob", "dave"]) micGrant[id] = (await firstEventSince(subs[id], t0, "audible", micSid)).t - t0;
  results.micGrantMs = micGrant;
  console.log("   mic grant -> audible (ms)", micGrant);

  // alice turns her camera on after the permissions were set
  const camSid = await alice.call("publishCamera", { preset: "h540", simulcast: true });
  results.sids = { micSid, camSid };
  r = await received(S, 3000);
  check("a camera published after the permissions starts hidden from everyone", S.every((c) => !gets(r[c.identity], "video")), r);

  // modified subscribers ask for everything
  for (const c of S) {
    await c.call("trySubscribeAll");
    await c.call("rawSubscribeAll");
  }
  await sleep(1500);
  r = await received(S, 3000);
  check(
    "modified subscribers still get no camera; carol and erin still no mic",
    S.every((c) => !gets(r[c.identity], "video")) && !gets(r.carol, "audio") && !gets(r.erin, "audio") && gets(r.bob, "audio") && gets(r.dave, "audio"),
    r,
  );

  // final per-track permissions
  const finalPerms = (withCarol = true) => [
    { participantIdentity: "bob", allowAll: false, allowedTrackSids: [micSid] },
    ...(withCarol ? [{ participantIdentity: "carol", allowAll: false, allowedTrackSids: [camSid] }] : []),
    { participantIdentity: "dave", allowAll: false, allowedTrackSids: [micSid, camSid] },
    nothing("erin"),
  ];
  t0 = Date.now();
  await alice.call("setPerms", false, finalPerms());
  const carolFirst = await firstEventSince(subs.carol, t0, "first-frame", camSid);
  const daveFirst = await firstEventSince(subs.dave, t0, "first-frame", camSid);
  results.firstGrant = { carolMs: carolFirst.t - t0, daveMs: daveFirst.t - t0, carolFrame: carolFirst, daveFrame: daveFirst };
  console.log("   camera grant -> first decoded frame (ms)", results.firstGrant.carolMs, results.firstGrant.daveMs);

  // attack again with the final permissions in place
  for (const c of S) {
    await c.call("trySubscribeAll");
    await c.call("rawSubscribeAll");
  }
  await sleep(1500);
  r = await received(S, 3000);
  results.finalReceived = r;
  const want = { bob: [true, false], carol: [false, true], dave: [true, true], erin: [false, false] };
  check(
    "each modified subscriber gets exactly what alice allowed (bob mic, carol camera, dave both, erin nothing)",
    Object.entries(want).every(([id, [a, v]]) => gets(r[id], "audio") === a && gets(r[id], "video") === v),
    r,
  );

  // grant/revoke carol's camera repeatedly
  const grants = [];
  const revokes = [];
  for (let i = 0; i < GRANTS; i++) {
    // when do carol's video packets stop growing?
    await subs.carol.call("startGapMonitor", "video");
    await sleep(300);
    t0 = Date.now();
    await alice.call("setPerms", false, finalPerms(false));
    const unsub = await firstEventSince(subs.carol, t0, "track-unsubscribed", camSid);
    await sleep(1000);
    const mon = await subs.carol.call("stopGapMonitor");
    revokes.push({ unsubscribedMs: unsub.t - t0, packetsStoppedMs: mon.to - t0 });
    await sleep(500);
    t0 = Date.now();
    await alice.call("setPerms", false, finalPerms(true));
    const sub = await firstEventSince(subs.carol, t0, "track-subscribed", camSid);
    const frame = await firstEventSince(subs.carol, t0, "first-frame", camSid);
    grants.push({ subscribedMs: sub.t - t0, firstFrameMs: frame.t - t0, width: frame.width });
    await sleep(500);
  }
  results.grants = grants;
  results.revokes = revokes;
  results.grantStats = {
    subscribed: stat(grants.map((g) => g.subscribedMs)),
    firstFrame: stat(grants.map((g) => g.firstFrameMs)),
    revokeUnsubscribed: stat(revokes.map((g) => g.unsubscribedMs)),
    revokePacketsStopped: stat(revokes.map((g) => g.packetsStoppedMs)),
  };
  console.log("   grant/revoke stats", JSON.stringify(results.grantStats));
  for (const c of [...S, alice]) await c.call("leave");

  // ---------------------------------------------------------------- part 2
  console.log("\n## Part 2: night backstop");
  const ROOM2 = "video-backstop";
  const viewer = await h.open("bob2", ROOM2);
  const pub = await h.open("alice2", ROOM2);
  const mic2 = await pub.call("publishMic");
  const cam2 = await pub.call("publishCamera", { preset: "h540", simulcast: true });
  await firstEventSince(viewer, 0, "first-frame", cam2);
  const sending = async (ms = 2000) => {
    const a = await pub.call("outbound");
    await sleep(ms);
    const b = await pub.call("outbound");
    return { audio: b.audio - a.audio, video: b.video - a.video };
  };
  const p2 = {};
  results.backstop = p2;

  // (a1) honest client, server mute
  t0 = Date.now();
  const muted1 = await rooms.mutePublishedTrack(ROOM2, "alice2", cam2, true);
  await sleep(500);
  p2.a1 = {
    apiReturnedMuted: muted1.muted,
    serverTrack: (await rooms.getParticipant(ROOM2, "alice2")).tracks.map((t) => ({ sid: t.sid, muted: t.muted })),
    publisherSaw: await pub.eventsSince(t0),
    publisherLocal: await pub.call("localTracks"),
    publisherSending: await sending(),
    viewerReceived: (await received([viewer]))[viewer.identity],
  };
  check("(a1) mutePublishedTrack: an honest client mutes and the viewer gets no video", !gets(p2.a1.viewerReceived, "video"), p2.a1);
  // honest client unmutes itself through the SDK
  t0 = Date.now();
  await pub.call("unmute", cam2);
  await sleep(500);
  p2.a1unmute = { viewerReceived: (await received([viewer]))[viewer.identity], viewerSaw: await viewer.eventsSince(t0) };
  check("(a1) ...but the client can unmute itself (pub.unmute()) and the viewer gets video again", gets(p2.a1unmute.viewerReceived, "video"), p2.a1unmute);

  // (a2) modified client ignores the server's mute
  await pub.call("ignoreServerMute");
  t0 = Date.now();
  const muted2 = await rooms.mutePublishedTrack(ROOM2, "alice2", cam2, true);
  await sleep(500);
  p2.a2 = {
    apiReturnedMuted: muted2.muted,
    publisherSaw: await pub.eventsSince(t0),
    publisherSending: await sending(),
    viewerReceived: (await received([viewer]))[viewer.identity],
    serverTrack: (await rooms.getParticipant(ROOM2, "alice2")).tracks.map((t) => ({ sid: t.sid, muted: t.muted })),
  };
  // the finding: the server doesn't enforce its own mute
  check(
    "(a2) mutePublishedTrack is advisory: a client that ignores it is still forwarded to the viewer",
    gets(p2.a2.publisherSending, "video") && gets(p2.a2.viewerReceived, "video"),
    p2.a2,
  );
  t0 = Date.now();
  await pub.call("rawUnmute", cam2);
  await sleep(500);
  p2.a2unmute = {
    viewerReceived: (await received([viewer]))[viewer.identity],
    serverTrack: (await rooms.getParticipant(ROOM2, "alice2")).tracks.map((t) => ({ sid: t.sid, muted: t.muted })),
  };
  check("(a2) ...and after a raw unmute (MuteTrackRequest muted=false) it is still forwarded", gets(p2.a2unmute.viewerReceived, "video"), p2.a2unmute);

  // (b) permission update: microphone only. Pass the WHOLE permission:
  // ParticipantPermission fields left out default to false.
  const perm = (sources) => ({
    canPublish: true,
    canSubscribe: true,
    canPublishData: false,
    canPublishSources: sources,
  });
  // baseline: the biggest gap between audio packet arrivals with nothing changing
  await viewer.call("startGapMonitor");
  await sleep(2500);
  p2.micGapBaseline = await viewer.call("stopGapMonitor");
  await viewer.call("startGapMonitor");
  await sleep(1000);
  t0 = Date.now();
  const updated = await rooms.updateParticipant(ROOM2, "alice2", { permission: perm([TrackSource.MICROPHONE]) });
  const apiMs = Date.now() - t0;
  const localUnpub = await firstEventSince(pub, t0, "local-track-unpublished", cam2).catch((e) => ({ error: String(e) }));
  const viewerUnpub = await firstEventSince(viewer, t0, "track-unpublished", cam2).catch((e) => ({ error: String(e) }));
  await sleep(1500);
  const gap = await viewer.call("stopGapMonitor");
  p2.b = {
    apiMs,
    returnedTracks: updated.tracks.map((t) => ({ sid: t.sid, source: t.source })),
    publisherLocalUnpublishedMs: localUnpub.t ? localUnpub.t - t0 : localUnpub,
    viewerTrackUnpublishedMs: viewerUnpub.t ? viewerUnpub.t - t0 : viewerUnpub,
    publisherSaw: await pub.eventsSince(t0),
    publisherPermissions: await pub.call("localPermissions"),
    publisherLocal: await pub.call("localTracks"),
    serverTracks: (await rooms.getParticipant(ROOM2, "alice2")).tracks.map((t) => ({ sid: t.sid, source: t.source })),
    micGap: gap,
    viewerReceived: (await received([viewer]))[viewer.identity],
  };
  check(
    "(b) updateParticipant(canPublishSources:[MICROPHONE]) unpublishes the camera at once; mic stays",
    p2.b.serverTracks.every((t) => t.sid !== cam2) && p2.b.serverTracks.some((t) => t.sid === mic2) && !gets(p2.b.viewerReceived, "video") && gets(p2.b.viewerReceived, "audio"),
    p2.b,
  );
  check(
    "(b) no audio gap on the mic beyond the idle baseline (+50 ms)",
    gap.maxGapMs < p2.micGapBaseline.maxGapMs + 50,
    { during: gap, baseline: p2.micGapBaseline },
  );

  p2.bHonestRepublish = await pub.call("tryPublishCamera");
  check("(b) the SDK refuses to republish the camera", !p2.bHonestRepublish.ok, p2.bHonestRepublish);
  t0 = Date.now();
  p2.bForcedRepublish = await pub.call("tryPublishCamera", { force: true });
  await sleep(1000);
  p2.bForced = {
    serverTracks: (await rooms.getParticipant(ROOM2, "alice2")).tracks.map((t) => ({ sid: t.sid, source: t.source })),
    viewerSaw: await viewer.eventsSince(t0),
    viewerReceived: (await received([viewer]))[viewer.identity],
  };
  check(
    "(b) a modified client's forced camera publish is refused by the server",
    !p2.bForcedRepublish.ok && p2.bForced.serverTracks.length === 1 && !gets(p2.bForced.viewerReceived, "video"),
    { ...p2.bForcedRepublish, ...p2.bForced },
  );

  // restore at dawn
  t0 = Date.now();
  await rooms.updateParticipant(ROOM2, "alice2", { permission: perm([TrackSource.MICROPHONE, TrackSource.CAMERA]) });
  await sleep(500);
  p2.bRestore = { publisherPermissions: await pub.call("localPermissions") };
  p2.bRestore.republish = await pub.call("tryPublishCamera");
  if (p2.bRestore.republish.ok) {
    const f = await firstEventSince(viewer, t0, "first-frame", p2.bRestore.republish.sid).catch((e) => ({ error: String(e) }));
    p2.bRestore.viewerFirstFrameMs = f.t ? f.t - t0 : f;
  }
  check("(b) restoring [MICROPHONE, CAMERA] lets the client republish and be seen", p2.bRestore.republish.ok && typeof p2.bRestore.viewerFirstFrameMs === "number", p2.bRestore);

  // pitfall: a partial permission object
  await viewer.call("startGapMonitor");
  t0 = Date.now();
  const partial = await rooms.updateParticipant(ROOM2, "alice2", { permission: { canPublishSources: [TrackSource.MICROPHONE] } });
  await sleep(1500);
  p2.partial = {
    returnedPermission: partial.permission,
    serverTracks: (await rooms.getParticipant(ROOM2, "alice2")).tracks.map((t) => ({ sid: t.sid, source: t.source })),
    publisherSaw: await pub.eventsSince(t0),
    micGap: await viewer.call("stopGapMonitor"),
  };
  check(
    "(pitfall) a partial permission {canPublishSources:[MICROPHONE]} also resets canPublish/canSubscribe to false",
    partial.permission.canPublish === false || partial.permission.canSubscribe === false,
    p2.partial,
  );
} catch (e) {
  console.log("ERROR", e.stack);
  results.error = String(e.stack);
  process.exitCode = 1;
} finally {
  await saveResults("video", results);
  await h.close();
}
