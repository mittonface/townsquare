// @vitest-environment node
// Live-session lifecycle races (#155): two joins creating the same session,
// writes to a session after it closed, the deploy restart (old and new task
// sharing the store) and what close() waits for.
import { afterEach, describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { silentLogger, testAccounts } from "../helpers";
import { startV2Server } from "./helpers";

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
 * A memory store whose writes are counted, each taking `writeMs` (as over a
 * network); `holds` delays chosen calls until resolved.
 */
function countingStore({ writeMs = 0 } = {}) {
  const store = createMemoryStore();
  const writes = [];
  const holds = { get: new Map(), end: new Map() };
  return {
    ...store,
    writes,
    holds,
    async set(id, record) {
      writes.push({ id, version: record.version });
      if (writeMs) await new Promise((r) => setTimeout(r, writeMs));
      return store.set(id, record);
    },
    async get(id) {
      await holds.get.get(id)?.promise;
      return store.get(id);
    },
    async end(id, options) {
      await holds.end.get(id)?.promise;
      return store.end(id, options);
    },
  };
}

/** A socket the hub can talk to. */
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

/** Let pending promise callbacks (store calls) run. */
const settle = () => new Promise((r) => setTimeout(r, 5));

describe("hub races", () => {
  let hub;
  let store;
  let clock;
  let warnings;
  let n = 0;

  function start(options = {}) {
    clock = { t: 1_000_000 };
    store = countingStore();
    warnings = [];
    hub = createHub({
      store,
      sessionTtl: 10 * MINUTE,
      startupGrace: 0,
      now: () => clock.t,
      logger: {
        ...silentLogger,
        warn: (msg, fields) => warnings.push({ msg, ...fields }),
      },
      count: { outgoing() {}, applied() {}, rejected() {} },
      ...options,
    });
  }
  afterEach(() => hub?.close());

  function connect(session, account) {
    const ws = fakeSocket();
    hub.connection(ws, session, {
      account: { id: account, displayName: account },
      sessionKey: `key-${n++}`,
    });
    return ws;
  }

  async function join(session, as, account) {
    const ws = connect(session, account);
    await hub.message(ws, JSON.stringify({ t: "join", as }));
    return ws;
  }

  function command(ws, cmd) {
    const id = n++;
    hub.message(ws, JSON.stringify({ t: "command", id, command: cmd }));
    return ws.sent.find((m) => m.t === "result" && m.id === id);
  }

  const lastView = (ws) => ws.sent.findLast((m) => m.t === "view")?.view;

  describe("two joins creating the same session at once", () => {
    it("the same storyteller in two tabs shares one session", async () => {
      start();
      const one = connect("new", "st");
      const two = connect("new", "st");
      await Promise.all([
        hub.message(one, JSON.stringify({ t: "join", as: "storyteller" })),
        hub.message(two, JSON.stringify({ t: "join", as: "storyteller" })),
      ]);
      expect(one.sent[0]).toMatchObject({ t: "welcome" });
      expect(two.sent[0]).toMatchObject({ t: "welcome" });
      expect(hub.size).toBe(1);

      // a change in one tab reaches the other: they're the same session
      expect(command(two, { type: "addSeats", count: 2 })).toMatchObject({
        ok: true,
      });
      expect(lastView(one).public.seats).toHaveLength(2);
      await hub.flush();
      expect(warnings.map((w) => w.msg)).not.toContain(
        "stale session write rejected",
      );
      expect((await store.get("new")).state.public.seats).toHaveLength(2);
    });

    it("a second storyteller racing the first is refused", async () => {
      start();
      const one = connect("new", "alice");
      const two = connect("new", "bob");
      await Promise.all([
        hub.message(one, JSON.stringify({ t: "join", as: "storyteller" })),
        hub.message(two, JSON.stringify({ t: "join", as: "storyteller" })),
      ]);
      expect(one.sent[0]).toMatchObject({ t: "welcome" });
      expect(two.sent[0]).toMatchObject({
        t: "error",
        code: "not_storyteller",
      });
      expect(Object.keys(lastView(one).members ?? {})).toBeDefined();
      expect(lastView(one).members.map((m) => m.id)).toEqual(["alice"]);
    });
  });

  it("a deleted account's removal doesn't bring back a session closed meanwhile", async () => {
    start();
    const st = await join("closing", "storyteller", "st");
    await join("closing", "player", "gone");
    // a stored session the account is also in, slow to load
    const other = await join("other", "storyteller", "gone");
    other.readyState = 3;
    hub.disconnect(other);
    for (const ws of [st]) {
      ws.readyState = 3;
      hub.disconnect(ws);
    }
    await hub.flush();
    hub.close();
    // reload "other" from the store on a new hub, slowly
    const held = deferred();
    store.holds.get.set("other", held);
    hub = createHub({
      store,
      sessionTtl: 10 * MINUTE,
      startupGrace: 0,
      now: () => clock.t,
      logger: silentLogger,
      count: { outgoing() {}, applied() {}, rejected() {} },
    });
    const st2 = await join("closing", "storyteller", "st");
    st2.readyState = 3;
    hub.disconnect(st2);
    await hub.flush();

    // the deletion starts: "closing" is live, "other" is loading
    const removal = hub.removeAccount("gone", ["other"]);
    // meanwhile nobody comes back to "closing" for 10 minutes: it closes
    clock.t += 10 * MINUTE;
    await hub.sweepSessions();
    expect(await store.get("closing")).toBeUndefined();
    expect(await store.endedAt("closing")).toBe(clock.t);

    held.resolve();
    await removal;
    await hub.flush();
    // still closed: the removal didn't write it back
    expect(await store.get("closing")).toBeUndefined();
    // and the account left the session that was loading
    const otherState = (await store.get("other")).state;
    expect(Object.keys(otherState.members)).not.toContain("gone");
  });

  it("a write conflict while this server holds the sockets adopts the stored version", async () => {
    start();
    const st = await join("game", "storyteller", "st");
    await hub.flush();
    // another task (an old one, during a deploy) wrote a later version
    const stored = await store.get("game");
    await store.set("game", { ...stored, version: stored.version + 10 });

    expect(command(st, { type: "addSeats", count: 3 })).toMatchObject({
      ok: true,
    });
    await hub.flush();
    await settle();
    await hub.flush();
    // ours is what the connected clients see, so ours is kept
    const after = await store.get("game");
    expect(after.version).toBeGreaterThan(stored.version + 10);
    expect(after.state.public.seats).toHaveLength(3);
    // and the next write goes through too
    command(st, { type: "addSeats", count: 1 });
    await hub.flush();
    expect((await store.get("game")).state.public.seats).toHaveLength(4);
  });

  it("flush() waits for sessions being closed", async () => {
    start();
    const st = await join("game", "storyteller", "st");
    st.readyState = 3;
    hub.disconnect(st);
    await hub.flush();
    const held = deferred();
    store.holds.end.set("game", held);
    clock.t += 10 * MINUTE;
    const sweep = hub.sweepSessions();
    await settle();

    let flushed = false;
    const flush = hub.flush().then(() => (flushed = true));
    await settle();
    expect(flushed).toBe(false);
    held.resolve();
    await Promise.all([flush, sweep]);
    expect(flushed).toBe(true);
    expect(await store.endedAt("game")).toBe(clock.t);
  });
});

describe("shutting down (deploys)", () => {
  const servers = [];
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => s.stop()));
  });

  it("writes each session once, before telling clients to reconnect", async () => {
    const store = countingStore();
    const accounts = testAccounts();
    const old = await startV2Server({ store, accounts });
    servers.push(old);
    const st = await old.join("game", "storyteller");
    const players = [];
    for (let i = 0; i < 6; i++) {
      players.push(await old.join("game", "player", { name: `P${i}` }));
    }
    // every join's write has landed: count only the shutdown's
    await old.server.idle();
    const before = (await store.get("game")).version;
    store.writes.length = 0;
    // the client may see its close after the server has finished closing
    const versionAtClose = new Promise((resolve) => {
      st.ws.once("close", () => resolve(store.writes.at(-1)?.version));
    });
    await old.server.close();

    // one write for the session, landed before the clients were told to
    // reconnect, with every member disconnected (was 2 writes per member)
    const record = await store.get("game");
    expect(store.writes).toEqual([{ id: "game", version: before + 1 }]);
    expect(record.version).toBe(before + 1);
    expect(await versionAtClose).toBe(before + 1);
    expect(Object.values(record.state.members).some((m) => m.connected)).toBe(
      false,
    );
    expect(record.emptySince).not.toBeNull();
    expect(players).toHaveLength(6);
  });

  it("the new task's writes aren't refused after the clients move to it", async () => {
    const store = countingStore({ writeMs: 5 });
    const accounts = testAccounts();
    const warnings = [];
    const logger = {
      ...silentLogger,
      warn: (msg, fields) => warnings.push({ msg, ...fields }),
    };
    const old = await startV2Server({ store, accounts, logger });
    const next = await startV2Server({ store, accounts, logger });
    servers.push(old, next);
    const stAccount = accounts.create("Storyteller");
    const st = await old.join("game", "storyteller", { account: stAccount });
    const players = [];
    for (let i = 0; i < 6; i++) {
      players.push(await old.join("game", "player", { name: `P${i}` }));
    }
    await st.must({ type: "addSeats", count: 2 });

    // the deploy: the old task closes its sockets, clients reconnect at
    // once to the new one while the old one is still finishing
    const closing = old.server.close();
    await st.closed;
    const st2 = await next.join("game", "storyteller", { account: stAccount });
    await closing;
    servers.splice(servers.indexOf(old), 1);

    const view = await st2.must({ type: "addSeats", count: 1 });
    expect(view.public.seats).toHaveLength(3);
    await next.server.close();
    servers.splice(servers.indexOf(next), 1);
    expect((await store.get("game")).state.public.seats).toHaveLength(3);
    expect(warnings.map((w) => w.msg)).not.toContain(
      "stale session write rejected",
    );
  });
});
