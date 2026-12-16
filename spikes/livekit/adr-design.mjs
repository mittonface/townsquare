// Part 1 of the LiveKit spike (#38): ADR 0001's voice design exactly as
// written. One room per session; every token has canSubscribe: false; the
// server subscribes listeners with UpdateSubscriptions (server/voice's
// applySubscriptions); spectators are hidden: true, canPublish: false.
// Results: results/adr-design.json.
import {
  startHarness,
  createVoice,
  hearingFromConversations,
  checker,
  sleep,
  waitFor,
  subscribedTo,
  heardSince,
  summariseFrames,
  framesNaming,
  saveResults,
  rawToken,
  LIVEKIT_HTTP,
  API_KEY,
  API_SECRET,
} from "./harness.mjs";

const SPECTATOR = "spectator-sam";
const PLAYERS = ["alice", "bob", "carol", "dave", "erin"];
const results = { design: "ADR 0001 as written", startedAt: new Date().toISOString() };
const check = checker(results);

const voice = createVoice({ url: LIVEKIT_HTTP, apiKey: API_KEY, apiSecret: API_SECRET });
const rooms = voice.roomService;
const room = `adr-${Date.now()}`;
const h = await startHarness();
const c = {};
// ADR 0001's grants (server/voice now mints canSubscribe: true, after this).
const join = async (identity, kind) => {
  const spectator = kind === "spectator";
  const token = await rawToken(identity, { room, canPublish: !spectator, canSubscribe: false, hidden: spectator });
  c[identity] = await h.open(identity, token, { publish: kind !== "spectator" });
  return c[identity];
};

try {
  for (const id of PLAYERS) await join(id, "player");
  await waitFor(
    async () =>
      (await rooms.listParticipants(room)).filter((p) => p.tracks.length).length === PLAYERS.length,
    { what: "5 published tracks" },
  );
  results.tokenPermissions = c.alice.joined.permissions;

  // ------------------------------------------------- Q1: server subscribes
  await sleep(1500);
  const early = {};
  for (const id of PLAYERS) early[id] = (await c[id].eventsSince(0, "track-subscribed")).length;
  check("Q1: canSubscribe:false, nobody subscribed before the server acts", Object.values(early).every((n) => n === 0), early);

  const conversations = { square: ["alice", "bob", "carol"], whisper: ["dave", "erin"] };
  const t0 = Date.now();
  results.initialCalls = await voice.applySubscriptions(room, hearingFromConversations(conversations));
  await sleep(3000);
  const hears = {};
  const heard = {};
  for (const id of PLAYERS) {
    hears[id] = await subscribedTo(c[id]);
    heard[id] = await heardSince(c[id], t0);
  }
  results.afterServerSubscribe = { subscribed: hears, audible: heard };
  const expected = { alice: ["bob", "carol"], bob: ["alice", "carol"], carol: ["alice", "bob"], dave: ["erin"], erin: ["dave"] };
  check(
    "Q1: UpdateSubscriptions subscribes a canSubscribe:false participant",
    JSON.stringify(hears) === JSON.stringify(expected),
    { subscribed: hears, audible: heard, apiCalls: results.initialCalls.length },
  );

  // ---------------------------------- Q1 adversarial: self-subscribe
  const tAttack = Date.now();
  await c.alice.run(() => window.spike.trySubscribeAll());
  await c.alice.run(() => window.spike.rawSubscribeAll());
  const stolen = (await c.alice.eventsSince(tAttack)).filter((e) => e.type === "track-subscribed");
  check(
    "Q1: a modified client can't subscribe itself (setSubscribed(true), raw UpdateSubscription)",
    stolen.length === 0,
    { stolen },
  );

  // What would make the server's subscriptions take effect: granting
  // canSubscribe at runtime (UpdateParticipant). Then the client's own
  // requests apply too, so this doesn't rescue the design.
  const tFlip = Date.now();
  await rooms.updateParticipant(room, "alice", { permission: { canSubscribe: true, canPublish: true, canPublishSources: [2] } });
  await sleep(3000);
  results.afterGrantingCanSubscribe = {
    alice: await subscribedTo(c.alice),
    aliceHeard: await heardSince(c.alice, tFlip),
  };
  console.log("after UpdateParticipant(canSubscribe: true), alice hears", results.afterGrantingCanSubscribe);
  await rooms.updateParticipant(room, "alice", { permission: { canSubscribe: false, canPublish: true, canPublishSources: [2] } });
  await sleep(1500);
  results.afterRevokingCanSubscribe = await subscribedTo(c.alice);

  // ------------------------------------------------- Q2: hidden spectator
  const before = Date.now();
  const spectator = await join(SPECTATOR, "spectator");
  await sleep(2000);
  const visibility = {};
  for (const id of PLAYERS) {
    const events = (await c[id].eventsSince(before)).filter((e) => e.identity === SPECTATOR || e.speaker === SPECTATOR);
    visibility[id] = {
      events: events.length,
      inParticipantList: (await c[id].remotes()).some((r) => r.identity === SPECTATOR),
      rawFramesNamingSpectator: framesNaming(c[id], [SPECTATOR, spectator.sid]),
      numParticipantsSeen: summariseFrames(c[id].frames).numParticipants,
    };
  }
  results.spectatorVisibility = visibility;
  check(
    "Q2: hidden spectator absent from participant lists, events and raw signalling",
    Object.values(visibility).every((v) => !v.events && !v.inParticipantList && !v.rawFramesNamingSpectator),
    visibility,
  );
  const admin = await rooms.listParticipants(room);
  results.adminListIncludesSpectator = admin.some((p) => p.identity === SPECTATOR);
  results.spectatorSees = (await spectator.remotes()).map((r) => r.identity);

  const plain = await spectator.run(() => window.spike.tryPublish({ forcePermission: false }));
  const forced = await spectator.run(() => window.spike.tryPublish({ forcePermission: true }));
  await sleep(1000);
  const serverTracks = (await rooms.listParticipants(room)).find((p) => p.identity === SPECTATOR)?.tracks.length ?? 0;
  const announced = [];
  for (const id of PLAYERS) {
    if ((await c[id].eventsSince(before, "track-published")).some((e) => e.identity === SPECTATOR)) announced.push(id);
  }
  results.spectatorPublish = { plain, forced, serverTracks, announced };
  check("Q2: spectator can't publish (SDK refuses; forced, the server refuses)", !plain.ok && serverTracks === 0 && !announced.length, results.spectatorPublish);

  const tListen = Date.now();
  await voice.applySubscriptions(room, hearingFromConversations({ ...conversations, square: [...conversations.square, SPECTATOR] }));
  await sleep(3000);
  results.spectatorHears = { subscribed: await subscribedTo(spectator), audible: await heardSince(spectator, tListen) };
  check(
    "Q2: the server can subscribe the hidden spectator to the square",
    JSON.stringify(results.spectatorHears.subscribed) === JSON.stringify(["alice", "bob", "carol"]),
    results.spectatorHears,
  );

  // Raw signalling per client, for RESULTS.md.
  results.signalling = Object.fromEntries(Object.entries(c).map(([id, cl]) => [id, summariseFrames(cl.frames)]));
  results.events = {};
  for (const [id, cl] of Object.entries(c)) results.events[id] = await cl.events();
} finally {
  await h.close();
  await saveResults("adr-design", results);
}
const failed = Object.values(results.checks).filter((x) => !x.pass).length;
console.log(`\n${Object.keys(results.checks).length - failed}/${Object.keys(results.checks).length} checks passed`);
