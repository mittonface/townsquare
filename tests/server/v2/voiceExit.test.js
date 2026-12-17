// @vitest-environment node
// Leaving voice when someone leaves the game (#38): signing out removes a
// member from the LiveKit room at once, a dropped last socket after a grace
// period, and a failed removal is retried once. The hub is driven directly
// with fake sockets and timers; LiveKit is a fake RoomService.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { silentLogger } from "../helpers";

const require = createRequire(import.meta.url);
const { createHub } = require("../../../server/v2.js");
const { createMemoryStore } = require("../../../server/sessions.js");

const GRACE = 45_000;
const RETRY = 1000;

/** A socket the hub can talk to. */
function fakeSocket() {
  const ws = {
    readyState: 1,
    sent: [],
    send(text) {
      ws.sent.push(JSON.parse(text));
    },
    close() {
      ws.readyState = 2;
    },
  };
  return ws;
}

let hub;
let voice;
let logger;
let n = 0;

beforeEach(() => {
  vi.useFakeTimers();
  voice = {
    url: "ws://lk",
    mintToken: vi.fn(async ({ identity }) => `jwt-${identity}`),
    removeParticipant: vi.fn(async () => true),
  };
  logger = { ...silentLogger, warn: vi.fn() };
  hub = createHub({
    store: createMemoryStore(),
    sessionTtl: 60_000,
    logger,
    count: { outgoing() {}, applied() {}, rejected() {} },
    voice,
    voiceGrace: GRACE,
    voiceRetryMs: RETRY,
  });
  return () => {
    hub.close();
    vi.useRealTimers();
  };
});

/** Connect a socket as `account` in `session`, authenticated by `key`, and join. */
async function join(session, as, account, key = `key-${n++}`) {
  const ws = fakeSocket();
  hub.connection(ws, session, {
    account: { id: account, displayName: account },
    sessionKey: key,
  });
  hub.message(ws, JSON.stringify({ t: "join", as }));
  await vi.waitFor(() =>
    expect(ws.sent.some((m) => m.t === "view")).toBe(true),
  );
  return ws;
}

/** Close a socket the way server.js does. */
function drop(ws) {
  ws.readyState = 3;
  hub.disconnect(ws);
}

describe("leaving voice", () => {
  it("signing out removes the member from voice at once", async () => {
    await join("g1", "storyteller", "st");
    await join("g1", "player", "alice", "alice-key");
    hub.revokeSessions(["alice-key"]);
    await vi.waitFor(() =>
      expect(voice.removeParticipant).toHaveBeenCalledWith("g1", "alice"),
    );
  });

  it("signing out on one device leaves voice alone while another is still in the game", async () => {
    await join("g2", "storyteller", "st");
    await join("g2", "player", "alice", "laptop");
    await join("g2", "player", "alice", "phone");
    hub.revokeSessions(["laptop"]);
    await vi.advanceTimersByTimeAsync(GRACE * 2);
    expect(voice.removeParticipant).not.toHaveBeenCalled();
  });

  it("signing out a spectator removes their listener id", async () => {
    await join("g3", "storyteller", "st");
    const spec = await join("g3", "spectator", "watcher", "watch-key");
    hub.message(spec, JSON.stringify({ t: "voiceToken", id: 1 }));
    await vi.waitFor(() =>
      expect(spec.sent.some((m) => m.t === "voiceToken")).toBe(true),
    );
    const { identity } = spec.sent.find((m) => m.t === "voiceToken");
    expect(identity).toMatch(/^listener:/);
    hub.revokeSessions(["watch-key"]);
    await vi.waitFor(() =>
      expect(voice.removeParticipant).toHaveBeenCalledWith("g3", identity),
    );
  });

  it("a dropped last socket leaves voice after the grace period", async () => {
    await join("g4", "storyteller", "st");
    const alice = await join("g4", "player", "alice");
    drop(alice);
    await vi.advanceTimersByTimeAsync(GRACE - 1);
    expect(voice.removeParticipant).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(voice.removeParticipant).toHaveBeenCalledWith("g4", "alice");
  });

  it("reconnecting within the grace period keeps them in voice", async () => {
    await join("g5", "storyteller", "st");
    const alice = await join("g5", "player", "alice");
    drop(alice);
    await vi.advanceTimersByTimeAsync(GRACE / 2);
    await join("g5", "player", "alice");
    await vi.advanceTimersByTimeAsync(GRACE);
    expect(voice.removeParticipant).not.toHaveBeenCalled();
  });

  it("retries a failed removal once, then logs it", async () => {
    voice.removeParticipant.mockRejectedValue(new Error("unavailable"));
    await join("g6", "storyteller", "st");
    await join("g6", "player", "alice", "alice-key");
    hub.revokeSessions(["alice-key"]);
    await vi.advanceTimersByTimeAsync(0);
    expect(voice.removeParticipant).toHaveBeenCalledTimes(1);
    expect(logger.warn).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(RETRY);
    expect(voice.removeParticipant).toHaveBeenCalledTimes(2);
    expect(logger.warn).toHaveBeenCalledWith(
      "removing from voice failed",
      expect.objectContaining({ session: "g6" }),
    );
  });

  it("a retry that works logs nothing", async () => {
    voice.removeParticipant
      .mockRejectedValueOnce(new Error("blip"))
      .mockResolvedValue(true);
    await join("g7", "storyteller", "st");
    await join("g7", "player", "alice", "alice-key");
    hub.revokeSessions(["alice-key"]);
    await vi.advanceTimersByTimeAsync(RETRY);
    expect(voice.removeParticipant).toHaveBeenCalledTimes(2);
    expect(logger.warn).not.toHaveBeenCalled();
  });
});
