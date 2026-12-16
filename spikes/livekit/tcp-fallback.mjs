// Part 3 of the LiveKit spike (#38): with UDP blocked, do clients fall back
// to ICE over TCP (port 7881), and how long does joining take?
//
//   LIVEKIT_UDP_HOST_PORT=17882 docker compose -f spikes/livekit/docker-compose.yml up -d
//   node spikes/livekit/tcp-fallback.mjs
//
// (The server still advertises UDP 7882, which now goes nowhere, like a
// network that drops UDP.) Pass EXPECT=udp to check the normal setup.
// Results: results/tcp-fallback-<expect>.json.
import { startHarness, rawToken, checker, waitFor, heardSince, saveResults } from "./harness.mjs";

const expect = process.env.EXPECT ?? "tcp";
const results = { expect, startedAt: new Date().toISOString() };
const check = checker(results);
const h = await startHarness();
const room = `tcp-${Date.now()}`;
try {
  const t0 = Date.now();
  const a = await h.open("a", await rawToken("a", { room, canPublish: true, canSubscribe: true }));
  results.firstJoinMs = Date.now() - t0;
  const t1 = Date.now();
  const b = await h.open("b", await rawToken("b", { room, canPublish: true, canSubscribe: true }));
  results.secondJoinMs = Date.now() - t1;
  await waitFor(async () => (await heardSince(a, t1)).includes("b") && (await heardSince(b, t1)).includes("a"), {
    timeout: 20000,
    what: "a and b hearing each other",
  });
  const audible = Math.max(
    (await a.eventsSince(t1, "audible")).find((e) => e.speaker === "b").t,
    (await b.eventsSince(t1, "audible")).find((e) => e.speaker === "a").t,
  );
  results.joinToMutualAudioMs = audible - t1;
  results.transport = { a: await a.run(() => window.spike.connectionInfo()), b: await b.run(() => window.spike.connectionInfo()) };
  console.log(JSON.stringify(results));
  const protocols = [...results.transport.a, ...results.transport.b].map((t) => t.protocol);
  check(`both clients connected over ${expect} and hear each other`, protocols.length > 0 && protocols.every((p) => p === expect), { ...results, checks: undefined });
} finally {
  await h.close();
  await saveResults(`tcp-fallback-${expect}`, results);
}
