// Video spike (#129), part 3: load. Run from the project root:
//
//   docker compose -p townsquare-video-spike -f spikes/livekit/docker-compose.video.yml up -d
//   node spikes/livekit/video-load.mjs 2>&1 | tee spikes/livekit/results/video-load.log
//   DYNACAST=1 node spikes/livekit/video-load.mjs 2>&1 | tee spikes/livekit/results/video-load-dynacast.log
//   docker compose -p townsquare-video-spike -f spikes/livekit/docker-compose.video.yml down
//
// N (15) participants in one room, spread over BROWSERS (3) headless
// Chromium instances, each its own browser context. Each publishes a 440 Hz
// Web Audio "mic" and Chromium's fake camera at PRESET (h540: 960x540,
// VP8 simulcast with the SDK's default 180p and 360p lower layers) and
// subscribes to everyone else (autoSubscribe, adaptiveStream off).
//
// Phases, each WINDOW seconds (60) after a settle period:
//   audio  cameras off (audio only, baseline)
//   high   every subscriber takes every camera's top layer (adaptiveStream off
//          means this is what you get by default)
//   low    every subscriber asks for the low layer (setVideoQuality(LOW))
//
// Measured inside the LiveKit container: CPU from cgroup usage_usec, and
// rx/tx bytes and packets from /proc/net/dev (eth0), over each window; plus
// `docker stats` samples. DYNACAST=1 turns dynacast on (publishers pause
// layers nobody watches). Results: results/video-load[-dynacast].json.
import os from "node:os";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { startHarness, sleep, waitFor, saveResults, containerCounters, dockerStats } from "./video-harness.mjs";

const N = Number(process.env.N ?? 15);
const BROWSERS = Number(process.env.BROWSERS ?? 3);
const WINDOW = Number(process.env.WINDOW ?? 60);
const SETTLE = Number(process.env.SETTLE ?? 10);
const PRESET = process.env.PRESET ?? "h540";
const DYNACAST = process.env.DYNACAST === "1";
const name = DYNACAST ? "video-load-dynacast" : "video-load";
const results = { startedAt: new Date().toISOString(), N, BROWSERS, WINDOW, PRESET, DYNACAST, phases: {} };
const ROOM = `video-load-${Date.now()}`;

/** Total %CPU of Chromium processes on the host (100 = one core). */
async function chromiumCpu() {
  const { stdout } = await promisify(execFile)("ps", ["-A", "-o", "%cpu=,comm="]);
  return Math.round(
    stdout
      .split("\n")
      .filter((l) => /chrom/i.test(l))
      .reduce((sum, l) => sum + parseFloat(l), 0),
  );
}

async function measure(phase, clients) {
  console.log(`\n## ${phase}: settling ${SETTLE} s, measuring ${WINDOW} s`);
  await sleep(SETTLE * 1000);
  const inA = await Promise.all(clients.map((c) => c.call("inbound")));
  const outA = await Promise.all(clients.map((c) => c.call("outbound")));
  const a = await containerCounters();
  const samples = [];
  const end = Date.now() + WINDOW * 1000;
  while (Date.now() < end - 3000) {
    samples.push({ docker: await dockerStats(), chromiumCpu: await chromiumCpu(), load1: os.loadavg()[0] });
    await sleep(7000);
  }
  await sleep(Math.max(0, end - Date.now()));
  const b = await containerCounters();
  const inB = await Promise.all(clients.map((c) => c.call("inbound")));
  const outB = await Promise.all(clients.map((c) => c.call("outbound")));
  const detail = await clients[0].call("outboundDetail");
  const secs = (b.t - a.t) / 1000;
  const mbps = (bytes, per = 1) => +((bytes * 8) / secs / 1e6 / per).toFixed(2);
  const widths = {};
  inB.forEach((x) => x.video.widths.forEach((w) => (widths[w] = (widths[w] ?? 0) + 1)));
  const r = {
    seconds: +secs.toFixed(1),
    livekitCpuCores: +((b.cpuUsec - a.cpuUsec) / 1e6 / secs).toFixed(3),
    rxMbps: mbps(b.rxBytes - a.rxBytes),
    txMbps: mbps(b.txBytes - a.txBytes),
    rxPps: Math.round((b.rxPackets - a.rxPackets) / secs),
    txPps: Math.round((b.txPackets - a.txPackets) / secs),
    perClient: {
      upMbps: mbps(outB.reduce((s, x, i) => s + x.video + x.audio - outA[i].video - outA[i].audio, 0), clients.length),
      downVideoMbps: mbps(inB.reduce((s, x, i) => s + x.video.bytes - inA[i].video.bytes, 0), clients.length),
      downAudioMbps: mbps(inB.reduce((s, x, i) => s + x.audio.bytes - inA[i].audio.bytes, 0), clients.length),
      videoFramesPerSec: Math.round(inB.reduce((s, x, i) => s + x.video.frames - inA[i].video.frames, 0) / secs / clients.length),
    },
    receivedWidths: widths,
    publisherLayers: detail,
    samples,
  };
  results.phases[phase] = r;
  const { samples: _s, publisherLayers: _p, ...brief } = r;
  console.log(JSON.stringify(brief, null, 1));
  console.log("   publisher 0 layers:", JSON.stringify(detail));
  console.log("   samples:", samples.map((s) => `${s.docker} | chromium ${s.chromiumCpu}% | load ${s.load1.toFixed(1)}`).join("\n            "));
  await saveResults(name, results);
}

const h = await startHarness({ browsers: BROWSERS });
try {
  const clients = [];
  for (let i = 0; i < N; i++) {
    clients.push(await h.open(`p${String(i).padStart(2, "0")}`, ROOM, { watch: false, dynacast: DYNACAST }));
  }
  for (const c of clients) await c.call("publishMic");
  await measure("audio", clients);

  for (const c of clients) await c.call("publishCamera", { preset: PRESET, simulcast: true });
  await waitFor(
    async () => (await Promise.all(clients.map((c) => c.call("inbound")))).every((x) => x.video.widths.length === N - 1),
    { timeout: 60000, interval: 500, what: "every client decoding every camera" },
  );
  for (const c of clients) await c.call("setQuality", "HIGH");
  await measure("high", clients);

  for (const c of clients) await c.call("setQuality", "LOW");
  await measure("low", clients);
} catch (e) {
  console.log("ERROR", e.stack);
  results.error = String(e.stack);
  process.exitCode = 1;
} finally {
  await saveResults(name, results);
  await h.close();
}
