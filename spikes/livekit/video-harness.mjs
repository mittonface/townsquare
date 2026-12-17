// Shared pieces of the video spike (#129): LiveKit from
// docker-compose.video.yml on 17880-17882, a static server for
// video-page.html, headless Chromium with a fake camera, and helpers.
import { chromium } from "@playwright/test";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { AccessToken, TrackSource, RoomServiceClient } = require("livekit-server-sdk");
export { TrackSource };

export const here = path.dirname(fileURLToPath(import.meta.url));
export const LIVEKIT_HTTP = "http://127.0.0.1:17880";
export const LIVEKIT_WS = "ws://127.0.0.1:17880";
export const CONTAINER = "townsquare-video-spike-livekit";
const API_KEY = "spikekey";
const API_SECRET = "spike-secret-0123456789abcdef0123456789abcdef";
export const rooms = new RoomServiceClient(LIVEKIT_HTTP, API_KEY, API_SECRET);

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function waitFor(fn, { timeout = 10000, interval = 20, what = "condition" } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    const value = await fn();
    if (value) return value;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(interval);
  }
}

export function checker(results) {
  results.checks ??= {};
  return (name, pass, evidence) => {
    results.checks[name] = { pass, evidence };
    console.log(`${pass ? "PASS" : "FAIL"}  ${name}`);
    console.log("      ", JSON.stringify(evidence).slice(0, 600));
  };
}

const pct = (values, p) => {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)];
};
export const stat = (values) => ({
  n: values.length,
  p50: pct(values, 50),
  p95: pct(values, 95),
  min: Math.min(...values),
  max: Math.max(...values),
});

/** Players' grant (server/voice) plus the camera. */
export async function token(identity, room, grant = {}) {
  const t = new AccessToken(API_KEY, API_SECRET, { identity, name: identity, ttl: "1h" });
  t.addGrant({
    room,
    roomJoin: true,
    canPublish: true,
    canSubscribe: true,
    canPublishData: false,
    canPublishSources: [TrackSource.MICROPHONE, TrackSource.CAMERA],
    ...grant,
  });
  return t.toJwt();
}

async function startStatic() {
  const files = {
    "/": [path.join(here, "video-page.html"), "text/html"],
    "/livekit-client.umd.js": [
      path.join(here, "node_modules/livekit-client/dist/livekit-client.umd.js"),
      "text/javascript",
    ],
  };
  const server = createServer(async (req, res) => {
    const file = files[new URL(req.url, "http://x").pathname];
    if (!file) return res.writeHead(404).end();
    res.writeHead(200, { "content-type": file[1] }).end(await readFile(file[0]));
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  return { server, url: `http://localhost:${server.address().port}/` };
}

const launchBrowser = () =>
  chromium.launch({
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
      "--autoplay-policy=no-user-gesture-required",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
    ],
  });

/** @param {{browsers?: number}} opts pages are spread round-robin over this many Chromium instances */
export async function startHarness({ browsers: nBrowsers = 1 } = {}) {
  await waitFor(() => fetch(LIVEKIT_HTTP).then((r) => r.ok).catch(() => false), {
    timeout: 30000,
    what: "LiveKit on :17880",
  });
  const { server, url: pageUrl } = await startStatic();
  const browsers = await Promise.all(Array.from({ length: nBrowsers }, launchBrowser));
  const clients = [];

  async function open(identity, room, { grant, ...opts } = {}) {
    const browser = browsers[clients.length % browsers.length];
    const context = await browser.newContext({ permissions: ["camera", "microphone"] });
    const page = await context.newPage();
    page.on("pageerror", (e) => console.log(`[${identity}] pageerror`, e.message));
    if (process.env.DEBUG) page.on("console", (m) => console.log(`[${identity}]`, m.text().slice(0, 300)));
    await page.goto(pageUrl);
    const tok = await token(identity, room, grant);
    const joined = await page.evaluate(([u, t, o]) => window.spike.join(u, t, o), [LIVEKIT_WS, tok, opts]);
    const client = {
      identity,
      page,
      sid: joined.sid,
      call: (method, ...args) => page.evaluate(([m, a]) => window.spike[m](...a), [method, args]),
      eventsSince: async (t0, type) =>
        (await page.evaluate(() => window.spike.events)).filter((e) => e.t >= t0 && (!type || e.type === type)),
    };
    clients.push(client);
    return client;
  }

  async function close() {
    for (const c of clients) await c.call("leave").catch(() => {});
    await Promise.all(browsers.map((b) => b.close()));
    server.close();
  }

  return { open, close, clients };
}

/** CPU (cgroup usage_usec) and eth0 counters inside the LiveKit container. */
export async function containerCounters() {
  const run = promisify(execFile);
  const { stdout } = await run("docker", ["exec", CONTAINER, "cat", "/sys/fs/cgroup/cpu.stat", "/proc/net/dev"]);
  const usage = Number(/usage_usec (\d+)/.exec(stdout)[1]);
  const eth = stdout.split("\n").find((l) => l.trim().startsWith("eth0:"));
  const f = eth.split(":")[1].trim().split(/\s+/).map(Number);
  return { t: Date.now(), cpuUsec: usage, rxBytes: f[0], rxPackets: f[1], txBytes: f[8], txPackets: f[9] };
}

export async function dockerStats() {
  const run = promisify(execFile);
  const { stdout } = await run("docker", [
    "stats",
    "--no-stream",
    "--format",
    "{{.CPUPerc}} {{.MemUsage}} {{.NetIO}}",
    CONTAINER,
  ]);
  return stdout.trim();
}

export async function saveResults(name, results) {
  await mkdir(path.join(here, "results"), { recursive: true });
  await writeFile(path.join(here, "results", `${name}.json`), JSON.stringify(results, null, 2));
}
