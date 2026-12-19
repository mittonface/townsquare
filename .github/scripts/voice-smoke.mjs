#!/usr/bin/env node
// Voice smoke check after a deploy (#135): the path a player's voice takes,
// without a browser.
//
//   1. log in as the smoke-test account (POST /api/login)
//   2. host a throwaway live game over /v2/<session> and ask for a voice
//      token, as the app does (the server mints it with its LiveKit keys)
//   3. open LiveKit's signalling socket with that token and wait for the
//      `join` response: LiveKit accepted the token and the room is up
//
// Usage: node .github/scripts/voice-smoke.mjs
// Env:   SMOKE_BASE_URL   the site, e.g. https://play.example.org (required:
//                         no default, so a fork never checks another site)
//        SMOKE_EMAIL, SMOKE_PASSWORD   the smoke-test account (secrets)
//        GITHUB_STEP_SUMMARY   a result is appended when set
// Exit:  0 passed (or skipped with a warning: no credentials), 1 failed.
import { appendFileSync } from "node:fs";
import crypto from "node:crypto";
import { pathToFileURL } from "node:url";
import WebSocket from "ws";
import { SignalResponse } from "@livekit/protocol";

const STEP_TIMEOUT_MS = 15_000;

/** Fail with a message that says which step broke. */
export class SmokeError extends Error {}

/** Resolve with the first message `want` returns a value for; reject on close or timeout. */
function waitFor(ws, what, want, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => done(reject, new SmokeError(`${what}: no answer in ${timeoutMs}ms`)),
      timeoutMs,
    );
    const onMessage = (data, isBinary) => {
      let value;
      try {
        value = want(data, isBinary);
      } catch (error) {
        return done(reject, new SmokeError(`${what}: ${error.message}`));
      }
      if (value !== undefined) done(resolve, value);
    };
    const onClose = (code, reason) =>
      done(
        reject,
        new SmokeError(`${what}: socket closed (${code} ${reason}`.trim() + ")"),
      );
    const onError = (error) =>
      done(reject, new SmokeError(`${what}: ${error.message}`));
    function done(settle, value) {
      clearTimeout(timer);
      ws.off("message", onMessage);
      ws.off("close", onClose);
      ws.off("error", onError);
      settle(value);
    }
    ws.on("message", onMessage);
    ws.on("close", onClose);
    ws.on("error", onError);
    // what arrived between the socket opening and now (LiveKit speaks first)
    const early = ws.early ?? [];
    ws.early = null;
    for (const [data, isBinary] of early) onMessage(data, isBinary);
  });
}

/** Open a WebSocket; rejects with the HTTP status when the upgrade is refused. */
function open(url, what, options, timeoutMs) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(url, { handshakeTimeout: timeoutMs, ...options });
    ws.early = [];
    ws.on("message", (data, isBinary) => ws.early?.push([data, isBinary]));
    ws.once("open", () => resolve(ws));
    ws.once("unexpected-response", (req, res) =>
      reject(new SmokeError(`${what}: refused (HTTP ${res.statusCode})`)),
    );
    ws.once("error", (error) =>
      reject(new SmokeError(`${what}: ${error.message}`)),
    );
  });
}

/** The Set-Cookie headers of a response, as a Cookie header. */
function cookieHeader(response) {
  return response.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");
}

/**
 * Run the check. Resolves with the steps that passed; throws a SmokeError
 * naming the one that failed.
 *
 * @param {{baseUrl: string, email: string, password: string,
 *   timeoutMs?: number, log?: (line: string) => void}} options
 */
export async function voiceSmoke({
  baseUrl,
  email,
  password,
  timeoutMs = STEP_TIMEOUT_MS,
  log = () => {},
}) {
  const base = new URL(baseUrl);
  const origin = base.origin;
  const steps = [];
  const pass = (line) => {
    steps.push(line);
    log(line);
  };
  const sockets = [];

  try {
    // 1. log in
    let response;
    try {
      response = await fetch(new URL("/api/login", base), {
        method: "POST",
        headers: { "Content-Type": "application/json", Origin: origin },
        body: JSON.stringify({ email, password }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      throw new SmokeError(`login: ${error.message}`);
    }
    if (!response.ok) {
      throw new SmokeError(
        `login: HTTP ${response.status} (is the smoke account registered, and are SMOKE_EMAIL and SMOKE_PASSWORD right?)`,
      );
    }
    const cookie = cookieHeader(response);
    if (!cookie) throw new SmokeError("login: no session cookie");
    pass("logged in");

    // 2. a throwaway live game, and a voice token for its room
    const session = `smk${crypto.randomBytes(4).toString("hex").slice(0, 7)}`;
    const wsBase = new URL(base);
    wsBase.protocol = base.protocol === "https:" ? "wss:" : "ws:";
    const game = await open(
      new URL(`/v2/${session}`, wsBase).href,
      "game socket",
      { headers: { Origin: origin, Cookie: cookie } },
      timeoutMs,
    );
    sockets.push(game);
    const welcomed = waitFor(
      game,
      "join",
      (data) => {
        const message = JSON.parse(data.toString());
        if (message.t === "welcome") return message;
        if (message.t === "error") throw new Error(message.message);
      },
      timeoutMs,
    );
    game.send(JSON.stringify({ t: "join", as: "storyteller" }));
    const welcome = await welcomed;
    if (!welcome.voice) {
      throw new SmokeError(
        "voice is off on the game server (LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET unset)",
      );
    }
    pass(`joined game ${session}`);

    const tokenAnswer = waitFor(
      game,
      "voice token",
      (data) => {
        const message = JSON.parse(data.toString());
        if (message.t === "voiceToken" && message.id === 1) return message;
      },
      timeoutMs,
    );
    game.send(JSON.stringify({ t: "voiceToken", id: 1 }));
    const minted = await tokenAnswer;
    if (!minted.ok) throw new SmokeError(`voice token refused: ${minted.error}`);
    pass("got a voice token");

    // 3. LiveKit accepts it
    const rtc = new URL("/rtc", minted.url);
    rtc.search = new URLSearchParams({
      access_token: minted.token,
      protocol: "15",
      sdk: "js",
      version: "2.0.0",
      auto_subscribe: "1",
    }).toString();
    const where = `LiveKit ${minted.url}`;
    const livekit = await open(rtc.href, where, {}, timeoutMs);
    sockets.push(livekit);
    const joined = await waitFor(
      livekit,
      where,
      (data, isBinary) => {
        if (!isBinary) return undefined;
        const answer = SignalResponse.fromBinary(new Uint8Array(data));
        if (answer.message.case === "join") return answer.message.value;
        if (answer.message.case === "leave") {
          throw new Error("sent leave instead of join");
        }
      },
      timeoutMs,
    );
    if (joined.participant?.identity !== minted.identity) {
      throw new SmokeError(
        `${where}: joined as "${joined.participant?.identity}", not "${minted.identity}"`,
      );
    }
    pass(`LiveKit signalling joined room ${joined.room?.name}`);
    return steps;
  } finally {
    for (const ws of sockets) ws.terminate();
  }
}

async function main() {
  const { SMOKE_EMAIL: email, SMOKE_PASSWORD: password } = process.env;
  const baseUrl = process.env.SMOKE_BASE_URL;
  const summary = (text) => {
    if (process.env.GITHUB_STEP_SUMMARY) {
      appendFileSync(process.env.GITHUB_STEP_SUMMARY, text + "\n");
    }
  };
  if (!baseUrl) {
    const msg =
      "Voice smoke check failed: SMOKE_BASE_URL is not set (the Deploy workflow passes the site's URL).";
    console.error(`::error title=Voice smoke check::${msg}`);
    summary(`### Voice smoke check: FAILED\n\n${msg}\n`);
    return 1;
  }
  if (!email || !password) {
    const msg =
      "Voice smoke check skipped: set the SMOKE_EMAIL and SMOKE_PASSWORD secrets (infra/README.md, step 8).";
    console.log(`::warning title=Voice smoke check::${msg}`);
    summary(`### Voice smoke check\n\n${msg}\n`);
    return 0;
  }
  try {
    const steps = await voiceSmoke({
      baseUrl,
      email,
      password,
      log: (line) => console.log(`ok: ${line}`),
    });
    summary(
      `### Voice smoke check: passed\n\n${steps.map((s) => `- ${s}`).join("\n")}\n`,
    );
    return 0;
  } catch (error) {
    if (!(error instanceof SmokeError)) throw error;
    console.error(`::error title=Voice smoke check failed::${error.message}`);
    summary(`### Voice smoke check: FAILED\n\n${error.message}\n`);
    return 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  process.exitCode = await main();
}
