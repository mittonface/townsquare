// @vitest-environment node
// Session writes are coalesced (#157): the whole state is written as one
// JSONB value, so one write per change made a chat burst hundreds of writes
// (MBs), and a slow or unreachable database queued one state copy per change
// without bound. Now at most one write per session is in flight and one
// queued, which writes the latest state when it starts.
import { afterEach, describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { silentLogger } from "../helpers";

const require = createRequire(import.meta.url);
const { createHub } = require("../../../server/v2.js");
const { createMemoryStore } = require("../../../server/sessions.js");

const MINUTE = 60 * 1000;

/** A promise with its resolve exposed. */
function deferred() {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
}

/**
 * A memory store recording each write; while `held` is set, writes wait
 * for it (a slow or unreachable database). `fail` makes writes throw.
 */
function recordingStore() {
  const store = createMemoryStore();
  const recorder = {
    ...store,
    writes: [],
    inFlight: 0,
    maxInFlight: 0,
    held: null,
    fail: null,
    async set(id, record) {
      recorder.writes.push({
        id,
        version: record.version,
        state: record.state,
      });
      recorder.inFlight += 1;
      recorder.maxInFlight = Math.max(recorder.maxInFlight, recorder.inFlight);
      try {
        await recorder.held?.promise;
        if (recorder.fail) throw recorder.fail;
        return await store.set(id, record);
      } finally {
        recorder.inFlight -= 1;
      }
    },
  };
  return recorder;
}

function fakeSocket() {
  const ws = {
    readyState: 1,
    sent: [],
    send(text) {
      ws.sent.push(JSON.parse(text));
    },
    close(code) {
      ws.closedWith ??= code;
      ws.readyState = 3;
    },
  };
  return ws;
}

const settle = () => new Promise((r) => setTimeout(r, 5));

describe("session writes (#157)", () => {
  let hub;
  let store;
  let counted;
  let n = 0;

  function start(options = {}) {
    store ??= recordingStore();
    counted = { written: 0, failed: 0 };
    hub = createHub({
      store,
      sessionTtl: 10 * MINUTE,
      startupGrace: 0,
      logger: silentLogger,
      count: {
        outgoing() {},
        applied() {},
        rejected() {},
        sessionWritten: () => (counted.written += 1),
        sessionWriteFailed: () => (counted.failed += 1),
      },
      chatRateLimit: { burst: 1000, perSecond: 1000 },
      ...options,
    });
  }
  afterEach(async () => {
    if (store) store.held?.resolve();
    hub?.close();
    await hub?.flush();
    store = null;
  });

  async function join(session, as, account) {
    const ws = fakeSocket();
    hub.connection(ws, session, {
      account: { id: account, displayName: account },
      sessionKey: `key-${n++}`,
    });
    await hub.message(ws, JSON.stringify({ t: "join", as }));
    return ws;
  }

  function command(ws, cmd) {
    hub.message(ws, JSON.stringify({ t: "command", id: n++, command: cmd }));
  }

  const say = (ws, text) =>
    command(ws, { type: "sendMessage", channel: "public", text });

  it("writes a burst of changes once or twice, ending with the latest state", async () => {
    start({ persistDelay: 0 });
    const st = await join("burst", "storyteller", "st");
    await hub.flush();
    store.writes.length = 0;
    counted.written = 0;
    for (let i = 0; i < 100; i++) say(st, `message ${i}`);
    await hub.flush();
    // was 100: one per change
    expect(store.writes.length).toBeLessThanOrEqual(2);
    const last = store.writes.at(-1);
    expect(last.state.chat.public.messages.at(-1).text).toBe("message 99");
    expect((await store.get("burst")).version).toBe(last.version);
    expect(counted.written).toBe(store.writes.length);
  });

  it("holds at most one queued state while the database is slow", async () => {
    start({ persistDelay: 0 });
    const st = await join("slow", "storyteller", "st");
    await hub.flush();
    store.writes.length = 0;
    store.held = deferred();
    say(st, "first");
    await settle();
    // one write in flight, stuck; 200 more changes meanwhile
    for (let i = 0; i < 200; i++) say(st, `message ${i}`);
    await settle();
    expect(store.writes).toHaveLength(1);
    expect(store.inFlight).toBe(1);
    store.held.resolve();
    store.held = null;
    await hub.flush();
    // the stuck one, then the latest: not 201 queued copies
    expect(store.writes).toHaveLength(2);
    expect(store.maxInFlight).toBe(1);
    expect(store.writes[1].state.chat.public.messages.at(-1).text).toBe(
      "message 199",
    );
  });

  it("waits persistDelay for more changes, but flush() doesn't wait", async () => {
    start({ persistDelay: 60_000 });
    const st = await join("delay", "storyteller", "st");
    // a new session's row is created before the join (store.create, #281):
    // the join's own change waits like any other
    expect(await store.get("delay")).toBeDefined();
    say(st, "one");
    say(st, "two");
    await settle();
    expect(store.writes).toHaveLength(0);
    await hub.flush();
    expect(store.writes).toHaveLength(1);
    expect(
      store.writes[0].state.chat.public.messages.map((m) => m.text),
    ).toEqual(["one", "two"]);
  });

  it("loading a session where everyone was connected writes it once", async () => {
    start({ persistDelay: 0 });
    const st = await join("reload", "storyteller", "st");
    for (let i = 0; i < 10; i++) await join("reload", "player", `p${i}`);
    await hub.flush();
    // the server stopped without closing its sockets: everyone still
    // connected in the stored state
    const stored = await store.get("reload");
    expect(
      Object.values(stored.state.members).filter((m) => m.connected),
    ).toHaveLength(11);
    hub = null;
    st.readyState = 3;
    start({ persistDelay: 0 });
    store.writes.length = 0;
    await join("reload", "player", "p0");
    await hub.flush();
    // was one per member marked disconnected (11), then the join's
    expect(store.writes.length).toBeLessThanOrEqual(2);
    const after = (await store.get("reload")).state.members;
    expect(Object.values(after).filter((m) => m.connected)).toHaveLength(1);
  });

  it("counts a failed write, and the next change writes again", async () => {
    start({ persistDelay: 0 });
    const st = await join("down", "storyteller", "st");
    await hub.flush();
    store.fail = new Error("connection refused");
    say(st, "lost for now");
    await hub.flush();
    expect(counted.failed).toBe(1);
    store.fail = null;
    say(st, "back");
    await hub.flush();
    const { messages } = (await store.get("down")).state.chat.public;
    expect(messages.map((m) => m.text)).toEqual(["lost for now", "back"]);
  });

  it("logs the first failed write, then one summary per interval (#258)", async () => {
    let t = 1_000_000;
    const records = [];
    const logger = {
      ...silentLogger,
      info: (message, fields) => records.push(["info", message, fields]),
      error: (message, fields) => records.push(["error", message, fields]),
    };
    start({ persistDelay: 0, now: () => t, logger, failureLogMs: 60_000 });
    const st = await join("outage", "storyteller", "st");
    await hub.flush();
    store.fail = new Error("connection refused");
    const fail = async (n) => {
      for (let i = 0; i < n; i++) {
        say(st, `lost ${i}`);
        await hub.flush();
      }
    };
    await fail(50);
    // every failure is counted, but one line is logged
    expect(counted.failed).toBe(50);
    expect(records.filter((r) => r[0] === "error")).toHaveLength(1);
    t += 59_000;
    await fail(5);
    expect(records.filter((r) => r[0] === "error")).toHaveLength(1);
    t += 2_000;
    await fail(1);
    const errors = records.filter((r) => r[0] === "error");
    expect(counted.failed).toBe(56);
    expect(errors).toHaveLength(2);
    expect(errors[1][2].suppressed).toBe(54);
    // the database is back: the failures since the last line are reported
    await fail(3);
    store.fail = null;
    say(st, "back");
    await hub.flush();
    expect(records.at(-1)).toEqual([
      "info",
      "saving sessions works again",
      { suppressed: 3 },
    ]);
  });

  it("measures the bytes sent by message type (#257)", async () => {
    const sent = {};
    start({ persistDelay: 0 });
    hub.close();
    hub = createHub({
      store,
      sessionTtl: 10 * MINUTE,
      startupGrace: 0,
      logger: silentLogger,
      count: {
        outgoing() {},
        applied() {},
        rejected() {},
        sentBytes: (type, text) =>
          (sent[type] = (sent[type] ?? 0) + Buffer.byteLength(text)),
      },
      chatRateLimit: { burst: 1000, perSecond: 1000 },
    });
    const st = await join("bytes", "storyteller", "st");
    await hub.flush();
    const total = (type) =>
      st.sent
        .filter((m) => m.t === type)
        .reduce((n, m) => n + Buffer.byteLength(JSON.stringify(m)), 0);
    expect(sent.view).toBeGreaterThan(0);
    // equal to what the socket received (no whitespace in either)
    expect(sent.view).toBe(total("view"));
  });

  it("a closing session is ended with the version of its last write", async () => {
    let t = 1_000_000;
    start({ persistDelay: 60_000, now: () => t });
    const st = await join("closing", "storyteller", "st");
    say(st, "bye");
    st.readyState = 3;
    hub.disconnect(st);
    t += 10 * MINUTE;
    // the disconnect's write is still waiting its persistDelay
    await hub.sweepSessions();
    await hub.flush();
    expect(await store.get("closing")).toBeUndefined();
    expect(await store.endedAt("closing")).toBe(t);
  });
});
