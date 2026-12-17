// @vitest-environment node
// Leaving voice when someone leaves the game (#38): signing out removes a
// member from the LiveKit room at once, a dropped last socket after a grace
// period, and a failed removal is retried once. Reconciliation removes
// anyone in a voice room who may not be there (a kept token after a
// removal, a retired listener id, an old role's identity), from LiveKit's
// participant_joined webhook and a periodic sweep. The hub is driven
// directly with fake sockets and timers; LiveKit is a fake RoomService.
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
    setCameraAllowed: vi.fn(async () => true),
    rooms: {},
    listRooms: vi.fn(async () => Object.keys(voice.rooms)),
    listParticipants: vi.fn(async (room) =>
      (voice.rooms[room] ?? []).map((identity) => ({ identity })),
    ),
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
    voiceStartupGrace: 0,
  });
  return () => {
    hub.close();
    vi.useRealTimers();
  };
});

/** Open a socket as `account` in `session`, without joining yet. */
function connect(session, account, key = `key-${n++}`) {
  const ws = fakeSocket();
  hub.connection(ws, session, {
    account: { id: account, displayName: account },
    sessionKey: key,
  });
  return ws;
}

/** Send `command` from a joined socket; resolves with its result. */
async function command(ws, cmd) {
  const id = n++;
  hub.message(ws, JSON.stringify({ t: "command", id, command: cmd }));
  await vi.waitFor(() =>
    expect(ws.sent.some((m) => m.t === "result" && m.id === id)).toBe(true),
  );
  return ws.sent.find((m) => m.t === "result" && m.id === id);
}

/** A spectator socket's listener id, asking for a token. */
async function listenerOf(ws) {
  const id = n++;
  hub.message(ws, JSON.stringify({ t: "voiceToken", id }));
  await vi.waitFor(() =>
    expect(ws.sent.some((m) => m.t === "voiceToken" && m.id === id)).toBe(true),
  );
  return ws.sent.find((m) => m.t === "voiceToken" && m.id === id).identity;
}

const removed = () =>
  voice.removeParticipant.mock.calls.map(([room, id]) => `${room}/${id}`);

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

describe("the 45 s timer and rejoining", () => {
  it("a socket that starts connecting cancels the timer, before it has joined", async () => {
    await join("j1", "storyteller", "st");
    const alice = await join("j1", "player", "alice");
    drop(alice);
    await vi.advanceTimersByTimeAsync(GRACE - 10);
    connect("j1", "alice"); // reconnecting, join not sent yet
    await vi.advanceTimersByTimeAsync(GRACE * 2);
    expect(voice.removeParticipant).not.toHaveBeenCalled();
  });

  it("if that socket closes without joining, the timer starts again", async () => {
    await join("j2", "storyteller", "st");
    const alice = await join("j2", "player", "alice");
    drop(alice);
    const again = connect("j2", "alice");
    drop(again);
    await vi.advanceTimersByTimeAsync(GRACE);
    expect(removed()).toEqual(["j2/alice"]);
  });
});

describe("reconciling the voice room with the game", () => {
  it("lets in the current identity of a member with a socket, or in the grace period", async () => {
    await join("r1", "storyteller", "st");
    const alice = await join("r1", "player", "alice");
    hub.voiceParticipantJoined("r1", "st");
    hub.voiceParticipantJoined("r1", "alice");
    drop(alice);
    hub.voiceParticipantJoined("r1", "alice");
    await vi.advanceTimersByTimeAsync(0);
    expect(voice.removeParticipant).not.toHaveBeenCalled();
  });

  it("removes anyone else: unknown identities, signed-out members", async () => {
    await join("r2", "storyteller", "st");
    await join("r2", "player", "alice", "alice-key");
    hub.voiceParticipantJoined("r2", "mallory");
    hub.revokeSessions(["alice-key"]);
    // a modified client rejoining with the token it kept
    hub.voiceParticipantJoined("r2", "alice");
    await vi.advanceTimersByTimeAsync(0);
    expect(removed()).toEqual([
      "r2/mallory",
      "r2/alice", // signing out
      "r2/alice", // and again when it came back
    ]);
  });

  it("leaves rooms whose session isn't loaded here alone (another task's, during a deploy)", async () => {
    await join("mine", "storyteller", "st");
    hub.voiceParticipantJoined("elsewhere", "anyone");
    voice.rooms = { elsewhere: ["anyone", "listener:whoever"] };
    await hub.sweepVoice();
    await vi.advanceTimersByTimeAsync(0);
    expect(voice.removeParticipant).not.toHaveBeenCalled();
    expect(voice.listParticipants).not.toHaveBeenCalled();
  });

  it("removes a moved spectator rejoining under their retired listener id", async () => {
    const st = await join("r3", "storyteller", "st");
    const alice = await join("r3", "player", "alice");
    const spec = await join("r3", "spectator", "watcher");
    const old = await listenerOf(spec);
    await command(st, { type: "startConversation", with: ["alice"] });
    const view = alice.sent.filter((m) => m.t === "view").at(-1).view;
    await command(alice, {
      type: "respondToInvite",
      invite: view.conversations.invites[0].id,
      accept: true,
    });
    const conversation = Object.keys(view.conversations.byId)[0];
    await command(spec, { type: "enterConversation", conversation });
    const fresh = await listenerOf(spec);
    expect(fresh).not.toBe(old);
    voice.removeParticipant.mockClear();
    hub.voiceParticipantJoined("r3", old);
    hub.voiceParticipantJoined("r3", fresh);
    await vi.advanceTimersByTimeAsync(0);
    expect(removed()).toEqual([`r3/${old}`]);
  });

  it("removes a promoted spectator rejoining under their listener id, and a demoted storyteller as a speaker", async () => {
    const st = await join("r4", "storyteller", "st");
    const spec = await join("r4", "spectator", "watcher");
    const listener = await listenerOf(spec);
    await command(st, { type: "requestPromotion", member: "watcher" });
    const request = spec.sent.filter((m) => m.t === "view").at(-1).view
      .requests[0].id;
    await command(spec, { type: "respondToPromotion", request, accept: true });
    await command(st, { type: "stepDown" });
    voice.removeParticipant.mockClear();
    hub.voiceParticipantJoined("r4", listener); // old role
    hub.voiceParticipantJoined("r4", "st"); // old role: now a spectator
    hub.voiceParticipantJoined("r4", "watcher"); // current: a storyteller
    await vi.advanceTimersByTimeAsync(0);
    expect(removed()).toEqual([`r4/${listener}`, "r4/st"]);
  });

  it("the sweep checks every room's participants the same way", async () => {
    await join("s1", "storyteller", "st");
    await join("s1", "player", "alice");
    voice.rooms = { s1: ["st", "alice", "listener:ghost-000"], gone: ["x"] };
    await hub.sweepVoice();
    await vi.advanceTimersByTimeAsync(0);
    expect(removed()).toEqual(["s1/listener:ghost-000"]);
  });

  it("runs one sweep at a time", async () => {
    await join("s2", "storyteller", "st");
    voice.rooms = { s2: ["st"] };
    let release;
    voice.listParticipants.mockImplementationOnce(
      () => new Promise((resolve) => (release = () => resolve([]))),
    );
    const first = hub.sweepVoice();
    await vi.advanceTimersByTimeAsync(0);
    await hub.sweepVoice(); // skipped: the first is still waiting
    expect(voice.listRooms).toHaveBeenCalledTimes(1);
    release();
    await first;
    await hub.sweepVoice();
    expect(voice.listRooms).toHaveBeenCalledTimes(2);
  });

  it("a sweep that can't reach LiveKit logs it and changes nothing", async () => {
    voice.listRooms.mockRejectedValue(new Error("down"));
    await hub.sweepVoice();
    expect(voice.removeParticipant).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledWith(
      "listing voice rooms failed",
      expect.anything(),
    );
  });
});

describe("starting up", () => {
  it("removes nobody by sweep or webhook in the first minutes after start", async () => {
    hub.close();
    let t = 1_000_000;
    hub = createHub({
      store: createMemoryStore(),
      sessionTtl: 60_000,
      logger,
      count: { outgoing() {}, applied() {}, rejected() {} },
      voice,
      now: () => t,
    });
    await join("u1", "storyteller", "st");
    voice.rooms = { u1: ["st", "stranger"] };
    hub.voiceParticipantJoined("u1", "stranger");
    await hub.sweepVoice();
    await vi.advanceTimersByTimeAsync(0);
    expect(voice.removeParticipant).not.toHaveBeenCalled();
    t += 2 * 60 * 1000;
    await hub.sweepVoice();
    await vi.advanceTimersByTimeAsync(0);
    expect(removed()).toEqual(["u1/stranger"]);
  });
});

describe("dropping retired listener ids (#161)", () => {
  const views = (ws) => ws.sent.filter((m) => m.t === "view");

  it("drops them on the host's timer, in an update of its own", async () => {
    vi.setSystemTime(0);
    await join("p1", "storyteller", "st");
    const alice = await join("p1", "player", "alice");
    const spec = await join("p1", "spectator", "watcher");
    const old = await listenerOf(spec);
    expect((await command(spec, { type: "enterRoom", room: "tower" })).ok).toBe(
      true,
    );
    const fresh = await listenerOf(spec);
    expect(fresh).not.toBe(old);
    // retired but kept where it was: alice's lists still allow it
    expect(views(alice).at(-1).view.voice.hearers).toContain(old);
    const count = views(alice).length;
    await vi.advanceTimersByTimeAsync(59_000);
    expect(views(alice).length).toBe(count);
    await vi.advanceTimersByTimeAsync(1_000);
    const [before, after] = views(alice).slice(-2);
    expect(views(alice).length).toBe(count + 1);
    expect(after.view.voice.hearers).not.toContain(old);
    // only the retired id went: nothing else changed in that update
    expect(after.view.voice.viewers).toEqual(
      before.view.voice.viewers.filter((id) => id !== old),
    );
    expect(after.view.voice.viewers).toContain(fresh);
    // nothing retired now: no more updates
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(views(alice).length).toBe(count + 1);
  });
});
