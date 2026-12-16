import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, watch } from "vue";
import {
  apply,
  createGame,
  view as viewOf,
  type GameView,
  type Member,
} from "../../../engine/index.ts";
import { LocalGameClient } from "@/game/localClient";
import { SwitchableGameClient } from "@/game/switchableClient";
import {
  SESSION_KEY,
  configureSession,
  createSession,
  parseSessionId,
  useSession,
  type SessionOptions,
} from "@/game/session";
import { fakeSockets } from "../../helpers/fakeServerSocket.ts";
import { memoryStorage } from "../../helpers/game.ts";

// an account id
const ME = "5d0e8a9c-2b1f-4f5e-8a7d-1c2b3a4d5e6f";

function remoteView(kind: Member["kind"], players = 0): GameView {
  let state = createGame();
  const add = (id: string, k: Member["kind"]) => {
    const r = apply(
      state,
      { kind: "system" },
      {
        type: "addMember",
        member: { id, kind: k, name: "" },
      },
    );
    if (!r.ok) throw new Error(r.error);
    state = r.state;
  };
  add(ME, kind);
  for (let i = 0; i < players; i++) add(`p${i}`, "player");
  return viewOf(state, ME);
}

let net: ReturnType<typeof fakeSockets>;
let storage: ReturnType<typeof memoryStorage>;
let local: LocalGameClient;
let game: SwitchableGameClient;
let hash: string;

function setup(overrides: Partial<SessionOptions> = {}) {
  return createSession({
    game,
    local,
    url: "ws://server/",
    storage,
    location: {
      get href() {
        return "https://town.example/app/" + (hash ? "#" + hash : "");
      },
      get hash() {
        return hash ? "#" + hash : "";
      },
    },
    setHash: (h) => (hash = h),
    remote: { createSocket: net.createSocket, random: () => 0.5 },
    ...overrides,
  });
}

/** Let the client open the socket. */
const opened = () => vi.waitFor(() => expect(net.sockets.length).toBe(1));

function welcome(kind: Member["kind"], players = 0) {
  const socket = net.latest;
  socket.open();
  socket.receive({
    t: "welcome",
    protocol: 1,
    session: "abc",
    me: { id: ME, kind, name: "x", connected: true },
  });
  socket.receive({ t: "view", view: remoteView(kind, players) });
}

beforeEach(() => {
  net = fakeSockets();
  storage = memoryStorage();
  local = new LocalGameClient({ storage: null });
  game = new SwitchableGameClient(local);
  hash = "";
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  game.dispose();
  vi.useRealTimers();
});

describe("parseSessionId", () => {
  it.each([
    ["abc123", "abc123"],
    [" ABC ", "abc"],
    ["#abc", "abc"],
    ["https://clocktower.live/#Game7", "game7"],
    ["", null],
    ["a-b", null],
    ["elevenchars", null],
  ])("%j -> %j", (input, id) => {
    expect(parseSessionId(input)).toBe(id);
  });
});

describe("SwitchableGameClient", () => {
  it("follows the active client's view, me and mode, reactively", async () => {
    const other = new LocalGameClient({ storage: null, me: "st2" });
    const seen: string[] = [];
    watch(game.view, (v) => seen.push(v.me!.id));
    expect(game.mode).toBe("local");
    expect(game.me.value).toBe("storyteller");
    game.switchTo(other);
    await nextTick();
    expect(game.me.value).toBe("st2");
    expect(seen).toEqual(["st2"]);
    await game.send({ type: "addSeats", count: 2 });
    expect(other.view.value.public.seats).toHaveLength(2);
    expect(local.view.value.public.seats).toHaveLength(0);
    expect(game.view.value.public.seats).toHaveLength(2);
  });
});

describe("session: hosting", () => {
  it("connects as storyteller and switches the game to the live view", async () => {
    const session = setup();
    const hosting = session.host("ABC");
    expect(session.state.value).toMatchObject({
      mode: "remote",
      sessionId: "abc",
      role: "storyteller",
      connected: false,
    });
    expect(game.mode).toBe("remote");
    await opened();
    expect(net.latest.url).toBe("ws://server/v2/abc");
    welcome("storyteller", 2);
    await hosting;
    net.latest.receive({ t: "pong" });
    expect(session.state.value).toMatchObject({
      mode: "remote",
      connected: true,
      reconnecting: false,
      error: null,
      playerCount: 2,
    });
    expect(session.state.value.ping).not.toBeNull();
    // who we are comes from the session cookie, not the message
    expect(net.latest.sentOf("join")).toEqual([
      { t: "join", as: "storyteller" },
    ]);
    expect(game.me.value).toBe(ME);
    expect(hash).toBe("abc");
    expect(JSON.parse(storage.data.get(SESSION_KEY)!)).toEqual({
      id: "abc",
      role: "storyteller",
    });
    expect(session.shareUrl()).toBe("https://town.example/app/#abc");
  });

  it("keeps the local grimoire and returns to it on leave", async () => {
    await local.send({ type: "addSeats", count: 3 });
    const session = setup();
    const hosting = session.host("abc");
    await opened();
    welcome("storyteller");
    await hosting;
    const socket = net.latest;
    // the new live game is seeded from the local grimoire
    const [seed] = socket.sentOf("command");
    expect(seed).toMatchObject({
      command: { type: "importGame", seats: [{}, {}, {}] },
    });
    await session.leave();
    expect(socket.closedWith?.code).toBe(1000);
    expect(session.state.value).toMatchObject({
      mode: "local",
      sessionId: null,
      connected: false,
    });
    expect(game.active).toBe(local);
    expect(game.view.value.public.seats).toHaveLength(3);
    expect(hash).toBe("");
    expect(storage.data.has(SESSION_KEY)).toBe(false);
    expect(session.shareUrl()).toBeNull();
  });

  it("doesn't seed a live game that is already under way, or a player's join", async () => {
    await local.send({ type: "addSeats", count: 3 });
    const session = setup();
    let hosting = session.host("abc");
    await opened();
    net.latest.open();
    net.latest.receive({
      t: "welcome",
      protocol: 1,
      session: "abc",
      me: { id: ME, kind: "storyteller", name: "x", connected: true },
    });
    const live = createGame();
    const added = apply(
      live,
      { kind: "system" },
      {
        type: "addMember",
        member: { id: ME, kind: "storyteller", name: "" },
      },
    );
    if (!added.ok) throw new Error(added.error);
    const seated = apply(
      added.state,
      { kind: "member", id: ME },
      { type: "addSeats", count: 1 },
    );
    if (!seated.ok) throw new Error(seated.error);
    net.latest.receive({ t: "view", view: viewOf(seated.state, ME) });
    await hosting;
    expect(net.latest.sentOf("command")).toEqual([]);

    await session.leave();
    hosting = session.join("abc");
    await vi.waitFor(() => expect(net.sockets.length).toBe(2));
    net.latest.open();
    net.latest.receive({
      t: "welcome",
      protocol: 1,
      session: "abc",
      me: { id: ME, kind: "player", name: "", connected: true },
    });
    net.latest.receive({ t: "view", view: remoteView("player") });
    await hosting;
    expect(net.latest.sentOf("command")).toEqual([]);
  });

  it("goes back to local with the error when someone else hosts it (4005)", async () => {
    const session = setup();
    const hosting = session.host("abc");
    await opened();
    net.latest.open();
    net.latest.receive({ t: "error", code: "not_storyteller", message: "x" });
    net.latest.drop(4005);
    await hosting;
    expect(session.state.value).toMatchObject({
      mode: "local",
      sessionId: null,
      error: "not_storyteller",
    });
    expect(game.active).toBe(local);
    expect(hash).toBe("");
    // the next attempt clears the error
    void session.join("abc");
    expect(session.state.value.error).toBeNull();
  });

  it("rejects a malformed id without connecting", async () => {
    const session = setup();
    await session.host("not valid!");
    expect(session.state.value).toMatchObject({
      mode: "local",
      error: "invalid_session",
    });
    expect(net.sockets).toHaveLength(0);
  });
});

describe("session: joining", () => {
  it("joins as a player and shows the player's view", async () => {
    const session = setup();
    const joining = session.join("abc");
    await opened();
    welcome("player");
    await joining;
    expect(net.latest.sentOf("join")).toEqual([{ t: "join", as: "player" }]);
    expect(session.state.value).toMatchObject({
      role: "player",
      connected: true,
    });
    expect(game.view.value.grimoire).toBeNull();
  });

  it("joins as a spectator", async () => {
    const session = setup();
    void session.join("abc", "spectator");
    await opened();
    expect(net.latest.sentOf("join")).toEqual([]);
    net.latest.open();
    expect(net.latest.sentOf("join")).toEqual([{ t: "join", as: "spectator" }]);
  });

  it("reports the member's real kind after a resume", async () => {
    const session = setup();
    void session.join("abc");
    await opened();
    welcome("storyteller"); // promoted earlier
    expect(session.state.value.role).toBe("storyteller");
  });

  it("remembers a new role (promoted, stepped down) to resume as after a reload", async () => {
    const session = setup();
    const joining = session.join("abc");
    await opened();
    welcome("player");
    await joining;
    net.latest.receive({ t: "view", view: remoteView("storyteller") });
    await vi.waitFor(() =>
      expect(JSON.parse(storage.data.get(SESSION_KEY)!)).toEqual({
        id: "abc",
        role: "storyteller",
      }),
    );
    net.latest.receive({ t: "view", view: remoteView("spectator") });
    await vi.waitFor(() =>
      expect(JSON.parse(storage.data.get(SESSION_KEY)!).role).toBe("spectator"),
    );
  });

  it("shows reconnecting while the connection is down, and recovers", async () => {
    vi.useFakeTimers();
    const session = setup();
    const joining = session.join("abc");
    await vi.waitFor(() => expect(net.sockets.length).toBe(1));
    welcome("player");
    await joining;
    net.latest.drop(1006);
    expect(session.state.value).toMatchObject({
      mode: "remote",
      connected: false,
      reconnecting: true,
    });
    await vi.advanceTimersByTimeAsync(1000);
    welcome("player");
    expect(session.state.value).toMatchObject({
      connected: true,
      reconnecting: false,
    });
  });

  it("switching sessions leaves the previous one", async () => {
    const session = setup();
    void session.join("abc");
    await opened();
    const first = net.latest;
    welcome("player");
    void session.join("def");
    expect(first.closedWith?.code).toBe(1000);
    expect(session.state.value.sessionId).toBe("def");
  });
});

describe("session: resuming from the URL", () => {
  it("does nothing without a hash", async () => {
    await setup().resumeFromUrl();
    expect(net.sockets).toHaveLength(0);
  });

  it("joins the hash's session as a player", async () => {
    hash = "abc";
    const session = setup();
    void session.resumeFromUrl();
    await opened();
    net.latest.open();
    expect(net.latest.sentOf("join")[0]).toMatchObject({ as: "player" });
    expect(session.state.value.sessionId).toBe("abc");
  });

  it("rejoins as storyteller after a reload while hosting", async () => {
    hash = "abc";
    storage.data.set(
      SESSION_KEY,
      JSON.stringify({ id: "abc", role: "storyteller" }),
    );
    void setup().resumeFromUrl();
    await opened();
    net.latest.open();
    expect(net.latest.sentOf("join")[0]).toMatchObject({ as: "storyteller" });
  });

  it("joins as a player when the saved session was another one", async () => {
    hash = "abc";
    storage.data.set(
      SESSION_KEY,
      JSON.stringify({ id: "zzz", role: "storyteller" }),
    );
    void setup().resumeFromUrl();
    await opened();
    net.latest.open();
    expect(net.latest.sentOf("join")[0]).toMatchObject({ as: "player" });
  });

  it("says what it would join, without connecting (to sign in first)", () => {
    expect(setup().pendingFromUrl()).toBeNull();
    hash = "ABC";
    expect(setup().pendingFromUrl()).toEqual({
      sessionId: "abc",
      role: "player",
    });
    storage.data.set(
      SESSION_KEY,
      JSON.stringify({ id: "abc", role: "storyteller" }),
    );
    expect(setup().pendingFromUrl()).toEqual({
      sessionId: "abc",
      role: "storyteller",
    });
    hash = "not valid!";
    expect(setup().pendingFromUrl()).toBeNull();
    expect(net.sockets).toHaveLength(0);
  });
});

describe("session: accounts", () => {
  it("removes the interim identity's keys on load (ADR 0002)", () => {
    storage.data.set("playerId", "__s_x");
    storage.data.set("playerSecret", "secret");
    storage.data.set("other", "kept");
    setup();
    expect(storage.data.has("playerId")).toBe(false);
    expect(storage.data.has("playerSecret")).toBe(false);
    expect(storage.data.get("other")).toBe("kept");
  });

  it("goes back to local with signed_out when the server signs the socket out (4002)", async () => {
    const session = setup();
    const joining = session.join("abc");
    await opened();
    welcome("player");
    await joining;
    net.latest.receive({ t: "error", code: "signed_out", message: "x" });
    net.latest.drop(4002);
    expect(session.state.value).toMatchObject({
      mode: "local",
      sessionId: null,
      error: "signed_out",
    });
    expect(game.mode).toBe("local");
    expect(hash).toBe("");
    expect(storage.data.has(SESSION_KEY)).toBe(false);
  });

  it("goes back to local with signed_out when a refused upgrade finds us signed out", async () => {
    const session = setup({
      remote: {
        createSocket: net.createSocket,
        random: () => 0.5,
        stillSignedIn: async () => false,
      },
    });
    void session.join("abc");
    await opened();
    net.latest.drop(1006); // the server refused the upgrade: 401
    await vi.waitFor(() => expect(session.state.value.mode).toBe("local"));
    expect(session.state.value.error).toBe("signed_out");
  });

  it("leave(error) keeps the reason, even when already local", async () => {
    const session = setup();
    void session.join("abc");
    await opened();
    await session.leave("signed_out");
    expect(session.state.value).toMatchObject({
      mode: "local",
      error: "signed_out",
    });
    await session.leave();
    expect(session.state.value.error).toBe("signed_out");
  });
});

describe("useSession", () => {
  it("reports local mode before it is configured", () => {
    const session = useSession();
    expect(session.state.value.mode).toBe("local");
    expect(session.shareUrl()).toBeNull();
  });

  it("delegates to the configured session", async () => {
    const session = useSession();
    configureSession({
      game,
      local,
      url: "ws://server/",
      storage,
      setHash: (h) => (hash = h),
      remote: { createSocket: net.createSocket },
    });
    void session.join("abc");
    expect(session.state.value).toMatchObject({
      mode: "remote",
      sessionId: "abc",
    });
    await opened();
    await session.leave();
    expect(session.state.value.mode).toBe("local");
  });
});
