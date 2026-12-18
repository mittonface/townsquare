import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  apply,
  createGame,
  view as viewOf,
  type GameView,
  type Member,
} from "../../../engine/index.ts";
import {
  RemoteGameClient,
  resolveServerUrl,
  sessionUrl,
  type RemoteGameClientOptions,
} from "@/game/remoteClient";
import {
  fakeSockets,
  type FakeSocket,
} from "../../helpers/fakeServerSocket.ts";

// an account id
const ME = "0b5c3f0e-6f0a-4c69-9d39-3f0e2a4b9c11";
const member: Member = {
  id: ME,
  kind: "player",
  name: "Pat",
  connected: true,
};

/** A view of a game with `me` in it, `seats` seats, at some version. */
function viewWith(seats = 0): GameView {
  let state = createGame();
  const step = (command: Parameters<typeof apply>[2]) => {
    const r = apply(state, { kind: "system" }, command);
    if (!r.ok) throw new Error(r.error);
    state = r.state;
  };
  step({ type: "addMember", member: { id: ME, kind: "player", name: "Pat" } });
  step({
    type: "addMember",
    member: { id: "st", kind: "storyteller", name: "S" },
  });
  if (seats) {
    const r = apply(
      state,
      { kind: "member", id: "st" },
      { type: "addSeats", count: seats },
    );
    if (!r.ok) throw new Error(r.error);
    state = r.state;
  }
  return viewOf(state, ME);
}

let net: ReturnType<typeof fakeSockets>;
const clients: RemoteGameClient[] = [];

function client(options: Partial<RemoteGameClientOptions> = {}) {
  const c = new RemoteGameClient({
    url: "ws://server:8001/",
    session: "abc",
    as: "player",
    createSocket: net.createSocket,
    random: () => 0.5, // no jitter
    ...options,
  });
  clients.push(c);
  return c;
}

/** Open the latest socket and answer the join. */
function welcome(socket: FakeSocket = net.latest, view = viewWith()) {
  socket.open();
  socket.receive({ t: "welcome", protocol: 1, session: "abc", me: member });
  socket.receive({ t: "view", view });
}

beforeEach(() => {
  net = fakeSockets();
  // protocol errors are logged; the tests check the state instead
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  clients.splice(0).forEach((c) => c.dispose());
  vi.useRealTimers();
});

describe("sessionUrl", () => {
  it("appends v2/<session> to the base, with or without a slash", () => {
    expect(sessionUrl("wss://x:8001/", "abc")).toBe("wss://x:8001/v2/abc");
    expect(sessionUrl("ws://x", "abc")).toBe("ws://x/v2/abc");
  });
});

describe("resolveServerUrl", () => {
  const https = { protocol: "https:", host: "example.com" };
  const http = { protocol: "http:", host: "localhost:8080" };

  it("defaults to the page's own origin, so the session cookie goes along", () => {
    expect(resolveServerUrl(undefined, https)).toBe("wss://example.com/");
    expect(resolveServerUrl("", http)).toBe("ws://localhost:8080/");
    expect(resolveServerUrl("/", http)).toBe("ws://localhost:8080/");
  });

  it("keeps an absolute ws(s):// override (VITE_WS_URL)", () => {
    expect(resolveServerUrl("ws://localhost:8001/", https)).toBe(
      "ws://localhost:8001/",
    );
    expect(resolveServerUrl("WSS://a.b/", http)).toBe("WSS://a.b/");
  });

  it("resolves a path against the page", () => {
    expect(resolveServerUrl("/game/", https)).toBe("wss://example.com/game/");
    expect(resolveServerUrl("game/", https)).toBe("wss://example.com/game/");
  });
});

describe("RemoteGameClient: joining", () => {
  it("opens /v2/<session> and joins with only the role: no credential", () => {
    const c = client();
    expect(c.mode).toBe("remote");
    expect(net.latest.url).toBe("ws://server:8001/v2/abc");
    net.latest.open();
    expect(net.latest.sent).toEqual([{ t: "join", as: "player" }]);
  });

  it("shows an empty view until the server's first view, then connects", async () => {
    const c = client();
    expect(c.view.value.public.seats).toEqual([]);
    expect(c.me.value).toBeNull();
    expect(c.connection.value.status).toBe("connecting");
    const view = viewWith(2);
    welcome(net.latest, view);
    await c.ready;
    expect(c.me.value).toBe(ME);
    expect(c.connection.value).toMatchObject({
      status: "connected",
      member,
      error: null,
    });
    expect(c.view.value).toEqual(view);
    expect(Object.isFrozen(c.view.value)).toBe(true);
    expect(Object.isFrozen(c.view.value.public.seats)).toBe(true);
  });

  it("replaces the view on every view message", () => {
    const c = client();
    welcome();
    const first = c.view.value;
    net.latest.receive({ t: "view", view: viewWith(3) });
    expect(c.view.value).not.toBe(first);
    expect(c.view.value.public.seats).toHaveLength(3);
  });

  it("ignores malformed frames", () => {
    const c = client();
    welcome();
    net.latest.receive("{nope");
    expect(console.warn).toHaveBeenCalled();
    expect(c.connection.value.status).toBe("connected");
  });
});

describe("RemoteGameClient: send", () => {
  it("sends a command with an id and resolves on its result", async () => {
    const c = client();
    welcome();
    const pending = c.send({ type: "addSeats", count: 1 });
    const [sent] = net.latest.sentOf("command");
    expect(sent).toMatchObject({
      t: "command",
      command: { type: "addSeats", count: 1 },
    });
    net.latest.receive({ t: "result", id: sent.id as number, ok: true });
    expect(await pending).toEqual({ ok: true });
  });

  it("matches results by id and passes on the engine's error", async () => {
    const c = client();
    welcome();
    const a = c.send({ type: "addSeats", count: 1 });
    const b = c.send({ type: "removeSeat", seat: "x" });
    const [ca, cb] = net.latest.sentOf("command");
    expect(ca.id).not.toBe(cb.id);
    net.latest.receive({
      t: "result",
      id: cb.id as number,
      ok: false,
      error: "unknown seat x",
    });
    net.latest.receive({ t: "result", id: ca.id as number, ok: true });
    expect(await b).toEqual({ ok: false, error: "unknown seat x" });
    expect(await a).toEqual({ ok: true });
  });

  it("times out without a result", async () => {
    vi.useFakeTimers();
    const c = client({ commandTimeoutMs: 5000 });
    welcome();
    const pending = c.send({ type: "addSeats", count: 1 });
    vi.advanceTimersByTime(5000);
    expect(await pending).toEqual({
      ok: false,
      error: "the server didn't answer in time",
    });
  });

  it("fails fast before joining, and never throws", async () => {
    const c = client();
    expect(await c.send({ type: "addSeats", count: 1 })).toEqual({
      ok: false,
      error: "not connected to the live game",
    });
    net.latest.open(); // open but not welcomed
    expect((await c.send({ type: "addSeats", count: 1 })).ok).toBe(false);
  });

  it("fails pending commands when the connection drops", async () => {
    vi.useFakeTimers();
    const c = client();
    welcome();
    const pending = c.send({ type: "addSeats", count: 1 });
    net.latest.drop(1006);
    expect(await pending).toEqual({
      ok: false,
      error: "lost the connection to the live game",
    });
  });

  it("fails after dispose", async () => {
    const c = client();
    welcome();
    c.dispose();
    expect(await c.send({ type: "addSeats", count: 1 })).toEqual({
      ok: false,
      error: "the game is closed",
    });
  });
});

describe("RemoteGameClient: effects", () => {
  it("plays the sound for a notify to me, unless muted", () => {
    const playSound = vi.fn();
    let muted = false;
    client({ playSound, isMuted: () => muted });
    welcome();
    const notify = (to: string) =>
      net.latest.receive({
        t: "effect",
        effect: { type: "notify", to, reason: "characterSent" },
      });
    notify(ME);
    expect(playSound).toHaveBeenCalledOnce();
    notify("someone else");
    muted = true;
    notify(ME);
    expect(playSound).toHaveBeenCalledOnce();
  });

  it("tells onNotify of each notify to me, muted or not (#244)", () => {
    const onNotify = vi.fn();
    client({ playSound: vi.fn(), isMuted: () => true, onNotify });
    welcome();
    const effect = { type: "notify", to: ME, reason: "recall" } as const;
    net.latest.receive({ t: "effect", effect });
    net.latest.receive({
      t: "effect",
      effect: { ...effect, to: "someone else" },
    });
    expect(onNotify).toHaveBeenCalledExactlyOnceWith(effect);
  });

  it("reports analytics, timing day and night on its own clock", () => {
    const track = vi.fn();
    let now = 0;
    client({ track, now: () => now });
    welcome();
    const effect = (event: string, params: Record<string, unknown>) =>
      net.latest.receive({
        t: "effect",
        effect: { type: "analytics", event, params },
      });
    effect("nomination", { edition: "tb" });
    expect(track).toHaveBeenLastCalledWith("nomination", { edition: "tb" });
    effect("phase_change", { time: "night", nightNumber: 1 });
    now += 61_000;
    effect("phase_change", { time: "day", nightNumber: 1 });
    expect(track).toHaveBeenLastCalledWith("night_end", {
      duration: 61,
      nightNumber: 1,
    });
    expect(track).toHaveBeenCalledTimes(2);
  });
});

describe("RemoteGameClient: ping", () => {
  it("pings on joining and every interval, and records the round trip", () => {
    vi.useFakeTimers();
    let now = 1000;
    const c = client({ pingIntervalMs: 10_000, now: () => now });
    welcome();
    expect(net.latest.sentOf("ping")).toHaveLength(1);
    now += 42;
    net.latest.receive({ t: "pong", now: 5000 });
    expect(c.connection.value.ping).toBe(42);
    vi.advanceTimersByTime(10_000);
    expect(net.latest.sentOf("ping")).toHaveLength(2);
  });

  it("works out the offset to the server's clock from the fastest recent pong (#245)", () => {
    vi.useFakeTimers();
    let now = 1000;
    const c = client({ pingIntervalMs: 10_000, now: () => now });
    welcome();
    expect(c.connection.value.clockOffset).toBe(0);
    // a 40ms round trip: the server answered ~20ms ago, at 60_000
    now += 40;
    net.latest.receive({ t: "pong", now: 60_000 });
    expect(c.connection.value.clockOffset).toBe(60_000 + 20 - 1040);
    // a slow round trip doesn't replace the better sample
    now = 11_000;
    vi.advanceTimersByTime(10_000); // pings at 11_000
    now = 11_400;
    net.latest.receive({ t: "pong", now: 70_000 });
    expect(c.connection.value.clockOffset).toBe(60_000 + 20 - 1040);
    // a faster one does
    now = 21_000;
    vi.advanceTimersByTime(10_000); // pings at 21_000
    now = 21_010;
    net.latest.receive({ t: "pong", now: 90_000 });
    expect(c.connection.value.clockOffset).toBe(90_000 + 5 - 21_010);
  });

  it("treats a ping unanswered for a whole interval as a dropped connection", () => {
    vi.useFakeTimers();
    const c = client({ pingIntervalMs: 10_000 });
    welcome();
    const first = net.latest;
    vi.advanceTimersByTime(10_000); // the join ping was never answered
    expect(first.closedWith).not.toBeNull();
    expect(c.connection.value.status).toBe("reconnecting");
    vi.advanceTimersByTime(1000);
    expect(net.sockets).toHaveLength(2);
  });
});

describe("RemoteGameClient: reconnecting", () => {
  it("reconnects with exponential backoff, rejoins, and resets on success", async () => {
    vi.useFakeTimers();
    const c = client({
      backoff: { initialMs: 1000, factor: 2, maxMs: 5000, jitter: 0 },
    });
    welcome();
    const view = c.view.value;

    net.latest.drop(1006);
    expect(c.connection.value).toMatchObject({
      status: "reconnecting",
      attempts: 1,
    });
    expect(c.view.value).toBe(view); // keeps showing the last view
    vi.advanceTimersByTime(999);
    expect(net.sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(net.sockets).toHaveLength(2);

    net.latest.drop(1006); // failed to connect: wait 2s
    vi.advanceTimersByTime(1999);
    expect(net.sockets).toHaveLength(2);
    vi.advanceTimersByTime(1);
    expect(net.sockets).toHaveLength(3);

    net.latest.drop(1006); // 4s
    vi.advanceTimersByTime(4000);
    net.latest.drop(1006); // capped at 5s, not 8s
    vi.advanceTimersByTime(5000);
    expect(net.sockets).toHaveLength(5);

    welcome(net.latest, viewWith(1));
    expect(net.latest.sentOf("join")).toHaveLength(1);
    expect(c.connection.value).toMatchObject({
      status: "connected",
      attempts: 0,
    });
    expect(c.view.value.public.seats).toHaveLength(1);

    net.latest.drop(1001); // server restart: back to the first delay
    vi.advanceTimersByTime(1000);
    expect(net.sockets).toHaveLength(6);
  });

  it("applies jitter to the delay", () => {
    vi.useFakeTimers();
    client({
      backoff: { initialMs: 1000, jitter: 0.5 },
      random: () => 0, // the shortest: 1000 * (1 - 0.5)
    });
    welcome();
    net.latest.drop();
    vi.advanceTimersByTime(500);
    expect(net.sockets).toHaveLength(2);
  });

  it("waits at least 3 seconds after being rate limited (4003)", () => {
    vi.useFakeTimers();
    client({ backoff: { initialMs: 100, jitter: 0 } });
    welcome();
    net.latest.drop(4003);
    vi.advanceTimersByTime(2999);
    expect(net.sockets).toHaveLength(1);
    vi.advanceTimersByTime(1);
    expect(net.sockets).toHaveLength(2);
  });

  it("keeps retrying a session nobody hosts yet (4004), showing no_session", async () => {
    vi.useFakeTimers();
    const c = client({ backoff: { initialMs: 1000, jitter: 0 } });
    net.latest.open();
    net.latest.receive({
      t: "error",
      code: "no_session",
      message: "No storyteller has started this session yet.",
    });
    net.latest.drop(4004);
    await c.ready; // the first attempt settled
    expect(c.connection.value).toMatchObject({
      status: "reconnecting",
      error: "no_session",
    });
    vi.advanceTimersByTime(1000);
    welcome();
    expect(c.connection.value).toMatchObject({
      status: "connected",
      error: null,
    });
  });

  it.each([
    [4002, "signed_out"],
    [4005, "not_storyteller"],
    [4006, "account_deleted"],
    [4007, "session_ended"],
    [4008, "session_full"],
    [4009, "sandbox_not_allowed"],
  ])("doesn't reconnect after %i, and reports %s", async (code, error) => {
    vi.useFakeTimers();
    const c = client();
    net.latest.open();
    net.latest.receive({ t: "error", code: error as never, message: "no" });
    net.latest.drop(code);
    await c.ready;
    expect(c.connection.value).toMatchObject({ status: "closed", error });
    vi.advanceTimersByTime(60_000);
    expect(net.sockets).toHaveLength(1);
    expect((await c.send({ type: "addSeats", count: 1 })).ok).toBe(false);
  });

  it("treats a fatal error frame as fatal even if the close code is lost", () => {
    vi.useFakeTimers();
    const c = client();
    net.latest.open();
    net.latest.receive({ t: "error", code: "signed_out", message: "no" });
    net.latest.drop(1006);
    expect(c.connection.value).toMatchObject({
      status: "closed",
      error: "signed_out",
    });
  });

  it("asks whether we're still signed in when an upgrade is refused", async () => {
    vi.useFakeTimers();
    const stillSignedIn = vi.fn(async () => false);
    const c = client({ stillSignedIn });
    // never opened: the server refused the upgrade (401)
    net.latest.drop(1006);
    await vi.waitFor(() => expect(c.connection.value.status).toBe("closed"));
    expect(c.connection.value.error).toBe("signed_out");
    expect(stillSignedIn).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(60_000);
    expect(net.sockets).toHaveLength(1);
  });

  it("retries a refused upgrade while still signed in (e.g. the server restarting)", async () => {
    vi.useFakeTimers();
    const stillSignedIn = vi.fn(async () => true);
    const c = client({ stillSignedIn });
    net.latest.drop(1006);
    await vi.waitFor(() =>
      expect(c.connection.value.status).toBe("reconnecting"),
    );
    vi.advanceTimersByTime(1000);
    expect(net.sockets).toHaveLength(2);
    // a socket that opened and then dropped doesn't ask
    welcome();
    net.latest.drop(1006);
    expect(stillSignedIn).toHaveBeenCalledOnce();
  });
});

describe("RemoteGameClient: dispose", () => {
  it("closes the socket with 1000 and stops reconnecting", () => {
    vi.useFakeTimers();
    const c = client();
    welcome();
    const socket = net.latest;
    c.dispose();
    expect(socket.closedWith).toEqual({
      code: 1000,
      reason: "Left the session",
    });
    expect(c.connection.value.status).toBe("closed");
    socket.drop(1000); // a late close event is ignored
    vi.advanceTimersByTime(60_000);
    expect(net.sockets).toHaveLength(1);
  });

  it("cancels a scheduled reconnect", () => {
    vi.useFakeTimers();
    const c = client();
    welcome();
    net.latest.drop();
    c.dispose();
    vi.advanceTimersByTime(60_000);
    expect(net.sockets).toHaveLength(1);
  });
});

describe("RemoteGameClient: server error frames", () => {
  it("logs server text as arguments, never as the format string", () => {
    client();
    welcome();
    const hostile = "no %s %d %o";
    net.latest.receive({ t: "error", code: "x%s" as never, message: hostile });
    expect(console.warn).toHaveBeenCalledWith(
      "Live session error:",
      "x%s",
      hostile,
    );
  });
});

describe("RemoteGameClient: voice tokens", () => {
  it("reports whether the server has voice, from the welcome", () => {
    const c = client();
    net.latest.open();
    net.latest.receive({
      t: "welcome",
      protocol: 2,
      session: "abc",
      me: member,
      voice: true,
    });
    expect(c.connection.value.voice).toBe(true);
    const d = client();
    welcome();
    expect(d.connection.value.voice).toBe(false);
  });

  it("asks for a token and resolves with the answer to that request", async () => {
    const c = client();
    welcome();
    const pending = c.voiceToken();
    const [request] = net.latest.sentOf("voiceToken");
    expect(Object.keys(request).sort()).toEqual(["id", "t"]);
    net.latest.receive({
      t: "voiceToken",
      id: request.id as number,
      ok: true,
      url: "wss://lk",
      token: "jwt",
      identity: ME,
    });
    expect(await pending).toEqual({
      ok: true,
      url: "wss://lk",
      token: "jwt",
      identity: ME,
    });
  });

  it("passes on a refusal", async () => {
    const c = client();
    welcome();
    const pending = c.voiceToken();
    const [request] = net.latest.sentOf("voiceToken");
    net.latest.receive({
      t: "voiceToken",
      id: request.id as number,
      ok: false,
      error: "voice_disabled",
    });
    expect(await pending).toEqual({ ok: false, error: "voice_disabled" });
  });

  it("ignores voice answers whose id is not one it is waiting for", async () => {
    const c = client();
    welcome();
    const pending = c.voiceToken();
    const [request] = net.latest.sentOf("voiceToken");
    for (const id of ["constructor", "__proto__", "toString", 9999, -1]) {
      net.latest.receive({
        t: "voiceToken",
        id,
        ok: false,
        error: "x" as never,
      });
    }
    net.latest.receive({
      t: "voiceToken",
      id: request.id as number,
      ok: false,
      error: "voice_disabled",
    });
    expect(await pending).toEqual({ ok: false, error: "voice_disabled" });
  });

  it("fails without a joined socket, and when the connection drops", async () => {
    const c = client();
    expect(await c.voiceToken()).toEqual({
      ok: false,
      error: "not_connected",
    });
    welcome();
    const pending = c.voiceToken();
    net.latest.drop();
    expect(await pending).toEqual({ ok: false, error: "not_connected" });
  });
});

describe("RemoteGameClient: sandbox games (#248)", () => {
  /** The bot's view: a player's view of a game where `bot-1` is a bot. */
  function botView(): GameView {
    let state = createGame("tb", { sandbox: true });
    for (const member of [
      { id: ME, kind: "storyteller" as const, name: "Pat" },
      {
        id: "bot-1",
        kind: "player" as const,
        name: "Bot 1",
        bot: true as const,
      },
    ]) {
      const r = apply(state, { kind: "system" }, { type: "addMember", member });
      if (!r.ok) throw new Error(r.error);
      state = r.state;
    }
    return viewOf(state, "bot-1");
  }

  it("asks for a sandbox game only when told to", () => {
    client({ as: "storyteller", sandbox: true });
    net.latest.open();
    expect(net.latest.sent).toEqual([
      { t: "join", as: "storyteller", sandbox: true },
    ]);
  });

  it("hosts (#281) until the first welcome, then rejoins without it", () => {
    vi.useFakeTimers();
    client({
      as: "storyteller",
      host: true,
      backoff: { initialMs: 1000, factor: 2, maxMs: 5000, jitter: 0 },
    });
    // the first attempt fails before a welcome: the retry still hosts
    net.latest.open();
    net.latest.drop(1006);
    vi.advanceTimersByTime(1000);
    welcome();
    expect(net.sockets.map((s) => s.sent[0])).toEqual([
      { t: "join", as: "storyteller", host: true },
      { t: "join", as: "storyteller", host: true },
    ]);
    // a reconnect to a game that may have ended since doesn't replace it
    net.latest.drop(1006);
    vi.advanceTimersByTime(1000);
    net.latest.open();
    expect(net.latest.sent[0]).toEqual({ t: "join", as: "storyteller" });
  });

  it("joins without host when a server that predates it refuses it", async () => {
    const c = client({ as: "storyteller", host: true });
    net.latest.open();
    expect(net.latest.sent).toEqual([
      { t: "join", as: "storyteller", host: true },
    ]);
    net.latest.receive({
      t: "error",
      code: "bad_message",
      message: "Malformed message",
    });
    // the same socket, joined again as before #281
    expect(net.sockets).toHaveLength(1);
    expect(net.latest.sent).toEqual([
      { t: "join", as: "storyteller", host: true },
      { t: "join", as: "storyteller" },
    ]);
    net.latest.receive({
      t: "welcome",
      protocol: 1,
      session: "abc",
      me: member,
    });
    net.latest.receive({ t: "view", view: viewWith() });
    await c.ready;
    expect(c.connection.value).toMatchObject({
      status: "connected",
      error: null,
    });
  });

  it("is a bot while the server sends its view, acting as it, and back", async () => {
    const c = client({ as: "storyteller" });
    welcome();
    await c.ready;
    expect(c.viewingAs.value).toBeNull();

    net.latest.receive({ t: "view", viewingAs: "bot-1", view: botView() });
    expect(c.viewingAs.value).toBe("bot-1");
    expect(c.me.value).toBe("bot-1");
    expect(c.view.value.me?.id).toBe("bot-1");

    // what the page does, the bot does
    const pending = c.send({ type: "claimSeat", seat: null });
    const [sent] = net.latest.sentOf("sandbox");
    expect(sent).toMatchObject({
      t: "sandbox",
      action: {
        kind: "command",
        bot: "bot-1",
        command: { type: "claimSeat", seat: null },
      },
    });
    net.latest.receive({ t: "result", id: sent.id as number, ok: true });
    expect(await pending).toEqual({ ok: true });
    expect(net.latest.sentOf("command")).toEqual([]);

    // our own commands still go as ourselves
    void c.sendAsSelf({ type: "addSeats", count: 1 });
    expect(net.latest.sentOf("command")).toMatchObject([
      { t: "command", command: { type: "addSeats", count: 1 } },
    ]);

    net.latest.receive({ t: "view", view: viewWith() });
    expect(c.viewingAs.value).toBeNull();
    expect(c.me.value).toBe(ME);
  });

  it("sends sandbox actions and resolves on their result", async () => {
    const c = client({ as: "storyteller" });
    welcome();
    const pending = c.sandbox({ kind: "addBots", count: 3 });
    const [sent] = net.latest.sentOf("sandbox");
    expect(sent).toMatchObject({ action: { kind: "addBots", count: 3 } });
    net.latest.receive({
      t: "result",
      id: sent.id as number,
      ok: false,
      error: "not a sandbox game",
    });
    expect(await pending).toEqual({ ok: false, error: "not a sandbox game" });
  });
});
