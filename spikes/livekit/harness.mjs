// Shared pieces of the LiveKit spike (#38): the local LiveKit's address and
// keys, a static server for page.html, headless Chromium, and helpers to
// open participants and read what they saw.
import { chromium } from "@playwright/test";
import { SignalResponse } from "@livekit/protocol";
import { createRequire } from "node:module";
import { createServer } from "node:http";
import { readFile, writeFile, mkdir } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
export const { createVoice, hearingFromConversations } = require("../../server/voice/index.js");
const { AccessToken, TrackSource } = require("livekit-server-sdk");

export const here = path.dirname(fileURLToPath(import.meta.url));
export const LIVEKIT_HTTP = "http://127.0.0.1:7880";
export const LIVEKIT_WS = "ws://127.0.0.1:7880";
export const API_KEY = "spikekey";
export const API_SECRET = "spike-secret-0123456789abcdef0123456789abcdef";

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

/** Collects named pass/fail checks with their evidence. */
export function checker(results) {
  results.checks ??= {};
  return (name, pass, evidence) => {
    results.checks[name] = { pass, evidence };
    console.log(`${pass ? "PASS" : "FAIL"}  ${name}`);
    if (!pass) console.log("      ", JSON.stringify(evidence).slice(0, 2000));
  };
}

/** A token with an arbitrary grant, for designs server/voice doesn't mint. */
export async function rawToken(identity, grant, ttl = "1h") {
  const token = new AccessToken(API_KEY, API_SECRET, { identity, name: identity, ttl });
  token.addGrant({ roomJoin: true, canPublishSources: [TrackSource.MICROPHONE], ...grant });
  return token.toJwt();
}

/** Serves page.html and the livekit-client UMD bundle. */
async function startStatic() {
  const files = {
    "/": [path.join(here, "page.html"), "text/html"],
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

/**
 * Everything a client's signalling WebSocket received, decoded. This is what
 * a modified client could see, whatever the SDK chooses to surface.
 */
function recordSignalling(page, frames) {
  page.on("websocket", (ws) => {
    ws.on("framereceived", ({ payload }) => {
      if (typeof payload === "string") return;
      const raw = Buffer.from(payload);
      let msg;
      try {
        msg = SignalResponse.fromBinary(raw);
      } catch {
        msg = null;
      }
      frames.push({ t: Date.now(), url: ws.url(), raw, msg });
    });
  });
}

/** Participant identities and room counts named in decoded signal frames. */
export function summariseFrames(frames) {
  const identities = new Set();
  const numParticipants = [];
  const cases = {};
  for (const { msg } of frames) {
    if (!msg) continue;
    const { case: kind, value } = msg.message;
    cases[kind] = (cases[kind] ?? 0) + 1;
    if (kind === "join") {
      identities.add(value.participant.identity);
      value.otherParticipants.forEach((p) => identities.add(p.identity));
      numParticipants.push(value.room?.numParticipants);
    }
    if (kind === "update") value.participants.forEach((p) => identities.add(p.identity));
    if (kind === "roomUpdate") numParticipants.push(value.room?.numParticipants);
  }
  return { identities: [...identities].sort(), numParticipants, cases };
}

/** How many of a client's raw signalling frames contain any of `needles`. */
export const framesNaming = (client, needles) =>
  client.frames.filter((f) => needles.some((n) => n && f.raw.includes(Buffer.from(n)))).length;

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

/** Speakers a client is subscribed to right now, sorted. */
export const subscribedTo = async (client) =>
  (await client.remotes())
    .filter((r) => r.tracks.some((t) => t.subscribed))
    .map((r) => r.identity)
    .sort();

/** Distinct speakers a client has had audio (audioLevel > 0.01) from since t0. */
export const heardSince = async (client, t0) =>
  [...new Set((await client.eventsSince(t0, "audible")).map((e) => e.speaker))].sort();

export async function startHarness() {
  await waitFor(() => fetch(LIVEKIT_HTTP).then((r) => r.ok).catch(() => false), {
    timeout: 30000,
    what: "LiveKit on :7880",
  });
  const { server, url: pageUrl } = await startStatic();
  const browser = await chromium.launch({
    args: [
      "--autoplay-policy=no-user-gesture-required",
      "--disable-background-timer-throttling",
      "--disable-renderer-backgrounding",
      "--disable-backgrounding-occluded-windows",
    ],
  });
  const clients = [];

  /**
   * Opens a participant in its own browser context and joins `token`'s room.
   * @param {string} identity
   * @param {string} token
   * @param {{publish?: boolean, autoSubscribe?: boolean, allow?: string[]}} options
   *   allow: identities allowed to subscribe to this participant's tracks
   */
  async function open(identity, token, { publish = true, autoSubscribe = true, allow } = {}) {
    const context = await browser.newContext();
    const page = await context.newPage();
    const frames = [];
    recordSignalling(page, frames);
    page.on("pageerror", (e) => console.log(`[${identity}] pageerror`, e.message));
    if (process.env.DEBUG) page.on("console", (m) => console.log(`[${identity}]`, m.text().slice(0, 300)));
    await page.goto(process.env.DEBUG ? `${pageUrl}?debug` : pageUrl);
    const joined = await page.evaluate(
      ([url, token, opts]) => window.spike.join(url, token, opts),
      [LIVEKIT_WS, token, { publish, autoSubscribe, allow }],
    );
    const client = {
      identity,
      page,
      frames,
      sid: joined.sid,
      joined,
      events: () => page.evaluate(() => window.spike.events),
      eventsSince: async (t0, type) =>
        (await page.evaluate(() => window.spike.events)).filter(
          (e) => e.t >= t0 && (!type || e.type === type),
        ),
      remotes: () => page.evaluate(() => window.spike.remotes()),
      run: (fn, arg) => page.evaluate(fn, arg),
    };
    clients.push(client);
    return client;
  }

  async function close() {
    for (const c of clients) await c.page.evaluate(() => window.spike.leave()).catch(() => {});
    await browser.close();
    server.close();
  }

  return { open, close, clients };
}

export async function saveResults(name, results) {
  await mkdir(path.join(here, "results"), { recursive: true });
  const strip = (key, value) => (key === "raw" ? undefined : value);
  await writeFile(path.join(here, "results", `${name}.json`), JSON.stringify(results, strip, 2));
}
