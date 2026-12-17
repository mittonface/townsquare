// @vitest-environment node
// One exception in the message path or a timer must not take the server, and
// every other game on it, down (#154): the hub catches it, logs and counts
// it, and closes only the socket concerned (1011) or drops the timer.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { silentLogger, testAccounts } from "../helpers";
import { startV2Server } from "./helpers";

const require = createRequire(import.meta.url);
const { createHub } = require("../../../server/v2.js");
const { createMemoryStore } = require("../../../server/sessions.js");

/** A socket the hub can talk to; `broken` makes every send throw. */
function fakeSocket() {
  const ws = {
    readyState: 1,
    sent: [],
    broken: false,
    closedWith: null,
    send(text) {
      if (ws.broken) throw new Error("send failed");
      ws.sent.push(JSON.parse(text));
    },
    close(code) {
      ws.closedWith ??= code;
      ws.readyState = 2;
    },
  };
  return ws;
}

/** A timers stand-in whose callbacks the test fires by hand. */
function manualTimers() {
  const pending = new Map();
  let next = 1;
  return {
    pending,
    setTimeout(fn, ms) {
      const id = next++;
      pending.set(id, { fn, ms });
      return id;
    },
    clearTimeout(id) {
      pending.delete(id);
    },
    /** Run (and forget) every pending callback that waits `ms`. */
    fire(ms) {
      for (const [id, t] of [...pending]) {
        if (t.ms !== ms) continue;
        pending.delete(id);
        t.fn();
      }
    },
  };
}

const GRACE = 5 * 60 * 1000;

describe("the hub survives a throwing handler", () => {
  let hub;
  let timers;
  let errors;
  let failures;
  let n = 0;

  beforeEach(() => {
    timers = manualTimers();
    errors = [];
    failures = [];
    hub = createHub({
      store: createMemoryStore(),
      sessionTtl: 60_000,
      storytellerGrace: GRACE,
      logger: {
        ...silentLogger,
        error: (msg, fields) => errors.push({ msg, ...fields }),
      },
      count: {
        outgoing() {},
        applied() {},
        rejected() {},
        failed: (where) => failures.push(where),
      },
      timers,
      voice: {
        url: "ws://lk",
        mintToken: vi.fn(async ({ identity }) => `jwt-${identity}`),
        removeParticipant: vi.fn(async () => true),
        setCameraAllowed: vi.fn(async () => true),
        listRooms: vi.fn(async () => []),
        listParticipants: vi.fn(async () => []),
      },
      voiceStartupGrace: 0,
    });
  });
  afterEach(() => {
    hub.close();
    vi.useRealTimers();
  });

  async function join(session, as, account) {
    const ws = fakeSocket();
    hub.connection(ws, session, {
      account: { id: account, displayName: account },
      sessionKey: `key-${n++}`,
    });
    await hub.message(ws, JSON.stringify({ t: "join", as }));
    expect(ws.sent.some((m) => m.t === "view")).toBe(true);
    return ws;
  }

  function command(ws, cmd) {
    return hub.message(
      ws,
      JSON.stringify({ t: "command", id: n++, command: cmd }),
    );
  }

  it("a command whose broadcast throws closes that socket with 1011", async () => {
    const st = await join("s1", "storyteller", "st");
    st.broken = true;
    expect(() => command(st, { type: "addSeats", count: 1 })).not.toThrow();
    expect(st.closedWith).toBe(1011);
    expect(errors).toEqual([
      expect.objectContaining({ msg: "handling a message failed" }),
    ]);
    expect(failures).toEqual(["message"]);

    // the hub carries on: another session works
    const other = await join("s2", "storyteller", "st2");
    await command(other, { type: "addSeats", count: 2 });
    expect(other.sent.at(-1)).toMatchObject({ t: "result", ok: true });
  });

  it("a voice token request whose broadcast throws doesn't reject", async () => {
    await join("s1", "storyteller", "st");
    const spec = await join("s1", "spectator", "spec");
    spec.broken = true;
    await expect(
      hub.message(spec, JSON.stringify({ t: "voiceToken", id: 1 })),
    ).resolves.toBeUndefined();
    expect(spec.closedWith).toBe(1011);
    expect(failures).toEqual(["message"]);
  });

  it("a disconnect whose broadcast throws is logged, not thrown", async () => {
    await join("s1", "storyteller", "st");
    const a = await join("s1", "player", "a");
    const b = await join("s1", "player", "b");
    b.broken = true;
    a.readyState = 3;
    expect(() => hub.disconnect(a)).not.toThrow();
    expect(failures).toEqual(["disconnect"]);
  });

  it("a storyteller grace timer that throws is logged and dropped", async () => {
    const st = await join("s1", "storyteller", "st");
    const a = await join("s1", "player", "a");
    st.readyState = 3;
    hub.disconnect(st);
    a.broken = true;
    expect(() => timers.fire(GRACE)).not.toThrow();
    expect(errors).toEqual([
      expect.objectContaining({ msg: "a timer failed", timer: "grace" }),
    ]);
    expect(failures).toEqual(["timer"]);
  });

  it("a vote clock tick that throws is logged and dropped", async () => {
    const st = await join("s1", "storyteller", "st");
    const a = await join("s1", "player", "a");
    const b = await join("s1", "player", "b");
    await command(st, { type: "addSeats", count: 2 });
    const seats = st.sent.findLast((m) => m.t === "view").view.public.seats;
    await command(a, { type: "claimSeat", seat: seats[0] });
    await command(b, { type: "claimSeat", seat: seats[1] });
    await command(st, {
      type: "nominate",
      nominator: seats[0],
      nominee: seats[1],
    });
    await command(st, { type: "setVotingSpeed", ms: 500 });
    await command(st, { type: "startVote", countdown: false });
    expect(failures).toEqual([]);
    a.broken = true;
    expect(timers.pending.size).toBeGreaterThan(0);
    expect(() => timers.fire(500)).not.toThrow();
    expect(errors).toEqual([
      expect.objectContaining({ msg: "a timer failed", timer: "vote" }),
    ]);
    // dropped: no further ticks
    expect([...timers.pending.values()].some((t) => t.ms === 500)).toBe(false);
    expect(failures).toEqual(["timer"]);
  });

  it("account events that throw in one session still reach the others", async () => {
    const one = await join("s1", "storyteller", "st");
    const two = await join("s2", "storyteller", "st");
    one.broken = true;
    expect(() =>
      hub.renameAccount({ id: "st", displayName: "Renamed" }),
    ).not.toThrow();
    const last = two.sent.findLast((m) => m.t === "view");
    expect(last.view.me.name).toBe("Renamed");
  });
});

describe("a session whose stored state breaks view()", () => {
  let srv;
  const uncaught = [];
  const onUncaught = (error) => uncaught.push(error);
  beforeEach(() => {
    uncaught.length = 0;
    process.on("uncaughtException", onUncaught);
  });
  afterEach(async () => {
    process.off("uncaughtException", onUncaught);
    await srv?.stop();
  });

  it("closes the socket whose command breaks and keeps the server up", async () => {
    const store = createMemoryStore();
    const accounts = testAccounts();
    const errors = [];
    const logger = {
      ...silentLogger,
      error: (msg, fields) => errors.push({ msg, ...fields }),
    };
    srv = await startV2Server({ store, accounts, logger });
    const st = accounts.create("Storyteller");
    const alice = accounts.create("Alice");
    const st1 = await srv.join("poisoned", "storyteller", { account: st });
    const a1 = await srv.join("poisoned", "player", { account: alice });
    const { public: pub } = await st1.must({ type: "addSeats", count: 1 });
    await a1.must({ type: "claimSeat", seat: pub.seats[0] });
    await srv.stop();

    // as if an older or buggy engine had saved something view() can't
    // read: harmless until a secret vote shows a player their own ballot
    const record = await store.get("poisoned");
    record.state.ballots.votes = null;
    record.version += 1;
    await store.set("poisoned", record);

    srv = await startV2Server({ store, accounts, logger });
    const st2 = await srv.join("poisoned", "storyteller", { account: st });
    await srv.join("poisoned", "player", { account: alice });
    st2.send({
      t: "command",
      id: 1,
      command: { type: "setSetting", key: "secretVote", value: true },
    });
    expect((await st2.closed).code).toBe(1011);

    // every other game on the server still works
    const other = await srv.join("healthy", "storyteller");
    const view = await other.must({ type: "addSeats", count: 3 });
    expect(view.public.seats).toHaveLength(3);
    expect(uncaught).toEqual([]);
    expect(errors.map((e) => e.msg)).toContain("handling a message failed");
  });
});
