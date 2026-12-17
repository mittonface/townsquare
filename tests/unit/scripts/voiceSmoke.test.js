// @vitest-environment node
// The post-deploy voice smoke check (.github/scripts/voice-smoke.mjs) against
// stand-ins for the game server and LiveKit, so every failure it reports is
// exercised without a database or a LiveKit server.
import http from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { SignalResponse } from "@livekit/protocol";
import { voiceSmoke } from "../../../.github/scripts/voice-smoke.mjs";

const COOKIE = "__Host-ts_session=abc";
const closers = [];
afterEach(async () => {
  while (closers.length) await closers.pop()();
});

/**
 * A fake site on a free port: /api/login, /v2/<session> (welcome and
 * voiceToken) and /rtc (LiveKit signalling). `behaviour` bends one step.
 */
async function fakeSite(behaviour = {}) {
  const seen = { cookie: undefined, origin: undefined, token: undefined };
  const server = http.createServer((req, res) => {
    if (req.url === "/api/login" && req.method === "POST") {
      const status = behaviour.login ?? 200;
      res.writeHead(status, {
        "Set-Cookie": status === 200 ? `${COOKIE}; Secure; HttpOnly` : [],
      });
      return res.end("{}");
    }
    res.writeHead(404).end();
  });
  const game = new WebSocketServer({ noServer: true });
  const livekit = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    const path = new URL(req.url, "http://x").pathname;
    if (path.startsWith("/v2/")) {
      seen.cookie = req.headers.cookie;
      seen.origin = req.headers.origin;
      if (behaviour.gameRefused) {
        socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
        return;
      }
      return game.handleUpgrade(req, socket, head, (ws) => {
        ws.on("message", (data) => {
          const message = JSON.parse(data.toString());
          if (message.t === "join") {
            ws.send(
              JSON.stringify({
                t: "welcome",
                voice: behaviour.voice ?? true,
              }),
            );
          } else if (message.t === "voiceToken") {
            ws.send(
              JSON.stringify({
                t: "voiceToken",
                id: message.id,
                ...(behaviour.tokenError
                  ? { ok: false, error: behaviour.tokenError }
                  : {
                      ok: true,
                      url: `ws://127.0.0.1:${server.address().port}`,
                      token: "jwt",
                      identity: "member-1",
                    }),
              }),
            );
          }
        });
      });
    }
    if (path === "/rtc") {
      seen.token = new URL(req.url, "http://x").searchParams.get(
        "access_token",
      );
      if (behaviour.livekitRefused) {
        socket.end("HTTP/1.1 401 Unauthorized\r\n\r\n");
        return;
      }
      return livekit.handleUpgrade(req, socket, head, (ws) => {
        const message = behaviour.livekitLeave
          ? { case: "leave", value: {} }
          : {
              case: "join",
              value: {
                room: { name: "room" },
                participant: {
                  identity: behaviour.livekitIdentity ?? "member-1",
                },
              },
            };
        ws.send(new SignalResponse({ message }).toBinary());
      });
    }
    socket.destroy();
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  closers.push(async () => {
    for (const ws of [...game.clients, ...livekit.clients]) ws.terminate();
    server.close();
  });
  return { baseUrl: `http://127.0.0.1:${server.address().port}`, seen };
}

const run = (baseUrl) =>
  voiceSmoke({
    baseUrl,
    email: "a@example.invalid",
    password: "pw",
    timeoutMs: 1000,
  });

describe("voice smoke check", () => {
  it("passes when login, the token and LiveKit's join all work", async () => {
    const { baseUrl, seen } = await fakeSite();
    const steps = await run(baseUrl);
    expect(steps).toHaveLength(4);
    expect(steps.at(-1)).toMatch(/LiveKit signalling joined room room/);
    // the session cookie and the site's own origin go with the game socket
    expect(seen.cookie).toBe(COOKIE);
    expect(seen.origin).toBe(baseUrl);
    expect(seen.token).toBe("jwt");
  });

  it.each([
    ["a refused login", { login: 401 }, /login: HTTP 401/],
    [
      "a refused game socket",
      { gameRefused: true },
      /game socket: refused \(HTTP 401\)/,
    ],
    ["voice switched off", { voice: false }, /voice is off/],
    [
      "a refused token",
      { tokenError: "unavailable" },
      /voice token refused: unavailable/,
    ],
    [
      "LiveKit refusing the token",
      { livekitRefused: true },
      /LiveKit ws:.*refused \(HTTP 401\)/,
    ],
    [
      "LiveKit sending leave",
      { livekitLeave: true },
      /sent leave instead of join/,
    ],
    [
      "LiveKit joining as someone else",
      { livekitIdentity: "other" },
      /joined as "other"/,
    ],
  ])("fails on %s", async (_name, behaviour, message) => {
    const { baseUrl } = await fakeSite(behaviour);
    await expect(run(baseUrl)).rejects.toThrow(message);
  });

  it("fails when nothing answers", async () => {
    await expect(run("http://127.0.0.1:1")).rejects.toThrow(/login:/);
  });
});
