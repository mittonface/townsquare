// Part 2 of the LiveKit spike (#38): designs that could replace ADR 0001's
// "canSubscribe: false + UpdateSubscriptions", which LiveKit doesn't support
// (adr-design.mjs). Same five players: alice, bob and carol in the square,
// dave and erin whispering; carol moves back and forth MOVES times.
//
//   P  publisher-gated, one room: canSubscribe: true; each publisher's client
//      lets only the listeners the control plane names subscribe to its track
//      (setTrackSubscriptionPermissions). A "move" is the control plane
//      pushing new allow lists to the affected publishers. Clients
//      autoSubscribe, so the allow lists alone decide.
//   PS P plus server subscriptions (server/voice's recommendation): clients
//      don't autoSubscribe; the server also calls applySubscriptions().
//   R  room per conversation: a token is only for one conversation's room; a
//      move is a new token, the client joining the new room and leaving the
//      old one, and the server removing it from the old room.
//
// Results: results/alternatives.json.
import { createRequire } from "node:module";
import {
  startHarness,
  rawToken,
  checker,
  sleep,
  waitFor,
  subscribedTo,
  heardSince,
  framesNaming,
  stat,
  saveResults,
  createVoice,
  hearingFromConversations,
  LIVEKIT_HTTP,
  LIVEKIT_WS,
  API_KEY,
  API_SECRET,
} from "./harness.mjs";

const require = createRequire(import.meta.url);
const { RoomServiceClient } = require("livekit-server-sdk");
const { allowLists } = require("../../server/voice/index.js");
const rooms = new RoomServiceClient(LIVEKIT_HTTP, API_KEY, API_SECRET);

const MOVES = Number(process.env.MOVES ?? 20);
const PLAYERS = ["alice", "bob", "carol", "dave", "erin"];
const SPECTATOR = "spec-7f3a9c"; // opaque per-session id: publishers must name it
const results = { startedAt: new Date().toISOString(), R: {} };
const check = checker(results);

const inSquare = { square: ["alice", "bob", "carol"], whisper: ["dave", "erin"] };
const inWhisper = { square: ["alice", "bob"], whisper: ["carol", "dave", "erin"] };

/** Wait for the latest of `type` events from each of `speakers` since t0. */
async function lastOf(client, t0, type, speakers, timeout = 5000) {
  return waitFor(
    async () => {
      const events = await client.eventsSince(t0, type);
      const times = speakers.map((s) => events.find((e) => (e.speaker ?? e.identity) === s)?.t);
      return times.every(Boolean) ? Math.max(...times) : null;
    },
    { timeout, what: `${client.identity}: ${type} from ${speakers}` },
  );
}

async function measureMoves(name, move, c) {
  const moves = [];
  for (let i = 0; i < MOVES; i++) {
    const toWhisper = i % 2 === 0;
    const gain = toWhisper ? ["dave", "erin"] : ["alice", "bob"];
    const lose = toWhisper ? ["alice", "bob"] : ["dave", "erin"];
    const t0 = Date.now();
    await move(toWhisper);
    const issued = Date.now();
    const subscribed = await lastOf(c.carol, t0, "track-subscribed", gain);
    const audible = await lastOf(c.carol, t0, "audible", gain);
    // the people carol joined hear her; the people she left stop hearing her
    const heardByNew = Math.max(...(await Promise.all(gain.map((id) => lastOf(c[id], t0, "audible", ["carol"])))));
    const stopHearingOld = Math.max(
      ...(await Promise.all(lose.map((id) => lastOf(c[id], t0, "track-unsubscribed", ["carol"])))),
    );
    const m = {
      direction: toWhisper ? "square->whisper" : "whisper->square",
      issueMs: issued - t0,
      subscribedMs: subscribed - t0,
      audibleMs: audible - t0,
      newGroupHearsMoverMs: heardByNew - t0,
      oldGroupStopsHearingMoverMs: stopHearingOld - t0,
    };
    moves.push(m);
    console.log(`${name} move ${String(i + 1).padStart(2)} ${m.direction}: carol hears new group ${m.audibleMs} ms, new group hears carol ${m.newGroupHearsMoverMs} ms, old group stops ${m.oldGroupStopsHearingMoverMs} ms`);
    await sleep(800);
  }
  const keys = ["issueMs", "subscribedMs", "audibleMs", "newGroupHearsMoverMs", "oldGroupStopsHearingMoverMs"];
  return { moves, latency: Object.fromEntries(keys.map((k) => [k, stat(moves.map((m) => m[k]))])) };
}

// ------------------------------------------------------------------ P
/**
 * @param {string} name "P" (clients autoSubscribe; allow lists alone decide)
 *   or "PS" (clients don't autoSubscribe; the server also subscribes them
 *   with applySubscriptions, as server/voice recommends)
 */
async function publisherGated(name) {
  const serverSubscribes = name === "PS";
  const out = (results[name] = {});
  const voice = createVoice({ url: LIVEKIT_HTTP, apiKey: API_KEY, apiSecret: API_SECRET });
  const h = await startHarness();
  const room = `${name.toLowerCase()}-${Date.now()}`;
  const c = {};
  const withSpectator = (conv) => ({ ...conv, square: [...conv.square, SPECTATOR] });
  /**
   * Push changed allow lists to clients, then (PS) apply subscriptions. In
   * the real app "then" means after the clients acknowledge. Sending both at
   * once (PS_PARALLEL=1) lets the server's subscribe reach LiveKit before
   * the publisher's permission, and LiveKit retries it ~200 ms later.
   */
  let current = new Map();
  const apply = async (conversations) => {
    const hearing = hearingFromConversations(conversations);
    const next = allowLists(hearing);
    const changed = [...next].filter(([id, list]) => c[id] && JSON.stringify(list) !== JSON.stringify(current.get(id)));
    const push = Promise.all(changed.map(([id, list]) => c[id].run((l) => window.spike.allowListeners(l), list)));
    if (!process.env.PS_PARALLEL) await push;
    await Promise.all([push, serverSubscribes ? voice.applySubscriptions(room, hearing) : null]);
    current = next;
  };
  try {
    const initialLists = allowLists(hearingFromConversations(inSquare));
    for (const id of PLAYERS) {
      const token = await voice.mintToken({ room, identity: id, name: id, kind: "player" });
      c[id] = await h.open(id, token, { publish: true, allow: initialLists.get(id), autoSubscribe: !serverSubscribes });
    }
    current = initialLists;
    await waitFor(async () => (await rooms.listParticipants(room)).filter((p) => p.tracks.length).length === 5, { what: "5 tracks" });
    if (serverSubscribes) await voice.applySubscriptions(room, hearingFromConversations(inSquare));
    await sleep(3000);
    const hears = {};
    const heard = {};
    for (const id of PLAYERS) {
      hears[id] = await subscribedTo(c[id]);
      heard[id] = await heardSince(c[id], 0);
    }
    const expected = { alice: ["bob", "carol"], bob: ["alice", "carol"], carol: ["alice", "bob"], dave: ["erin"], erin: ["dave"] };
    out.initial = { subscribed: hears, audible: heard };
    check(`${name}: each listener hears exactly the publishers that allow it`, JSON.stringify(heard) === JSON.stringify(expected), out.initial);

    const tAttack = Date.now();
    const viaSdk = await c.alice.run(() => window.spike.trySubscribeAll());
    await c.alice.run(() => window.spike.rawSubscribeAll());
    const stolen = (await c.alice.eventsSince(tAttack)).filter((e) => ["dave", "erin"].includes(e.speaker) && ["track-subscribed", "first-packet", "audible"].includes(e.type));
    const aliceHearsAfter = await subscribedTo(c.alice);
    out.attack = { stolen, aliceHearsAfter, view: viaSdk, events: await c.alice.eventsSince(tAttack) };
    check(
      `${name}: a modified listener can't subscribe to a track whose publisher didn't allow it`,
      !stolen.length && JSON.stringify(aliceHearsAfter) === JSON.stringify(["bob", "carol"]),
      out.attack,
    );

    // Hidden spectator listening to the square.
    const before = Date.now();
    const specToken = await voice.mintToken({ room, identity: SPECTATOR, kind: "spectator" });
    const spectator = (c[SPECTATOR] = await h.open(SPECTATOR, specToken, { publish: false, autoSubscribe: !serverSubscribes }));
    await apply(withSpectator(inSquare));
    await sleep(3000);
    const visibility = {};
    for (const id of PLAYERS) {
      visibility[id] = {
        events: (await c[id].eventsSince(before)).filter((e) => e.identity === SPECTATOR || e.speaker === SPECTATOR).length,
        inParticipantList: (await c[id].remotes()).some((r) => r.identity === SPECTATOR),
        rawFramesFromServerNamingSpectator: framesNaming(c[id], [SPECTATOR, spectator.sid]),
      };
    }
    const plain = await spectator.run(() => window.spike.tryPublish({ forcePermission: false }));
    out.spectator = { visibility, hears: await heardSince(spectator, before), publish: plain };
    check(
      `${name}: hidden spectator hears the square, can't publish, and the server never names it to players`,
      JSON.stringify(out.spectator.hears) === JSON.stringify(["alice", "bob", "carol"]) &&
        !plain.ok &&
        Object.values(visibility).every((v) => !v.events && !v.inParticipantList && !v.rawFramesFromServerNamingSpectator),
      out.spectator,
    );

    // Moves: the control plane pushes new allow lists to the publishers whose
    // list changed (page.evaluate stands in for the game socket), and in PS
    // also applies subscriptions.
    const move = (toWhisper) => apply(withSpectator(toWhisper ? inWhisper : inSquare));
    Object.assign(out, await measureMoves(name, move, c));
    // the transport the clients ended up on (tcp-fallback.mjs covers UDP blocked)
    out.transport = await c.dave.run(() => window.spike.connectionInfo());
  } finally {
    await h.close();
  }
}

// ------------------------------------------------------------------ R
async function roomPerConversation() {
  const h = await startHarness();
  const session = `r-${Date.now()}`;
  const roomOf = { square: `${session}-square`, whisper: `${session}-whisper` };
  const token = (id, conv, ttl = "30s") => rawToken(id, { room: roomOf[conv], canPublish: true, canSubscribe: true }, ttl);
  const c = {};
  try {
    for (const [conv, members] of Object.entries(inSquare)) {
      for (const id of members) c[id] = await h.open(id, await token(id, conv), { publish: true });
    }
    await sleep(3000);
    const heard = {};
    for (const id of PLAYERS) heard[id] = await heardSince(c[id], 0);
    results.R.initial = heard;
    const expected = { alice: ["bob", "carol"], bob: ["alice", "carol"], carol: ["alice", "bob"], dave: ["erin"], erin: ["dave"] };
    check("R: each participant hears exactly their conversation's room", JSON.stringify(heard) === JSON.stringify(expected), heard);

    let where = "square";
    const move = async (toWhisper) => {
      const from = where;
      where = toWhisper ? "whisper" : "square";
      const t = await token("carol", where);
      await c.carol.run(([url, t]) => window.spike.switchRoom(url, t, { publish: true }), [LIVEKIT_WS, t]);
      // enforcement: the server removes the mover from the old room
      await rooms.removeParticipant(roomOf[from], "carol").catch(() => {});
    };
    Object.assign(results.R, await measureMoves("R", move, c));

    // Adversarial: carol (now in the square) tries to get back into the whisper.
    const attacks = {};
    // the latest refresh token the server sent carol while she was in the whisper
    const refresh = c.carol.frames
      .filter((f) => f.msg?.message.case === "refreshToken")
      .map((f) => f.msg.message.value)
      .map((jwt) => ({ jwt, claims: JSON.parse(Buffer.from(jwt.split(".")[1], "base64url").toString()) }))
      .filter((r) => r.claims.video?.room === roomOf.whisper)
      .pop();
    results.R.refreshTokenClaims = refresh && { video: refresh.claims.video, ttlSeconds: refresh.claims.exp - refresh.claims.nbf };
    attacks.whisperRefreshTokenAfterLeaving = refresh
      ? await c.carol.run(([url, t]) => window.spike.probeRoom(url, t), [LIVEKIT_WS, refresh.jwt])
      : "no refresh token seen";
    // a short-lived whisper token, used after it expired (LiveKit allows 60 s
    // of clock skew past exp, so wait that out)
    const shortLived = await token("carol", "whisper", "3s");
    await sleep(65000);
    attacks.expiredWhisperToken = await c.carol.run(([url, t]) => window.spike.probeRoom(url, t), [LIVEKIT_WS, shortLived]);
    results.R.attacks = attacks;
    console.log("R attacks", JSON.stringify(attacks));
    check(
      "R: an expired whisper token can't rejoin the whisper",
      !attacks.expiredWhisperToken.joined,
      attacks.expiredWhisperToken,
    );
    check(
      "R: a refresh token from the whisper can't rejoin it after leaving",
      typeof attacks.whisperRefreshTokenAfterLeaving === "object" && !attacks.whisperRefreshTokenAfterLeaving.joined,
      { attack: attacks.whisperRefreshTokenAfterLeaving, claims: results.R.refreshTokenClaims },
    );
  } finally {
    await h.close();
  }
}

try {
  if (!process.env.ONLY || process.env.ONLY === "P") await publisherGated("P");
  if (!process.env.ONLY || process.env.ONLY === "PS") await publisherGated("PS");
  if (!process.env.ONLY || process.env.ONLY === "R") await roomPerConversation();
} finally {
  await saveResults(process.env.ONLY ? `alternatives-${process.env.ONLY}` : "alternatives", results);
}
for (const d of ["P", "PS", "R"]) if (results[d]?.latency) { console.log(`\n${d} latency (ms)`); console.table(results[d].latency); }
const failed = Object.values(results.checks).filter((x) => !x.pass).length;
console.log(`\n${Object.keys(results.checks).length - failed}/${Object.keys(results.checks).length} checks passed`);
