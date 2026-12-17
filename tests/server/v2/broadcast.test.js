// @vitest-environment node
// Broadcast cost (#158): a view goes only to sockets whose member can see
// something new, a socket that has fallen behind gets the latest view once
// it catches up rather than every one in between, one that stops reading is
// terminated, and one account can't open sockets without limit.
import { afterEach, describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { silentLogger } from "../helpers";

const require = createRequire(import.meta.url);
const { createHub } = require("../../../server/v2.js");
const { createMemoryStore } = require("../../../server/sessions.js");
const { CLOSE_CODES, ERROR_CODES } = require("../../../engine/protocol.ts");

/** A socket the hub can talk to, whose send buffer a test can fill. */
function fakeSocket() {
  const ws = {
    readyState: 1,
    bufferedAmount: 0,
    sent: [],
    /** callbacks of sends not yet "written out" */
    flushes: [],
    send(text, cb) {
      ws.sent.push(JSON.parse(text));
      if (cb) ws.flushes.push(cb);
    },
    close(code) {
      ws.closedWith ??= code;
      ws.readyState = 3;
    },
    terminate() {
      ws.terminated = true;
      ws.readyState = 3;
    },
  };
  return ws;
}

const views = (ws) => ws.sent.filter((m) => m.t === "view");

describe("broadcasting views (#158)", () => {
  let hub;
  let counted;
  let n = 0;

  function start(limits) {
    counted = { terminated: 0, refused: 0 };
    hub = createHub({
      limits,
      store: createMemoryStore(),
      sessionTtl: 10 * 60 * 1000,
      startupGrace: 0,
      logger: silentLogger,
      count: {
        outgoing() {},
        applied() {},
        rejected() {},
        terminatedBacklog: () => (counted.terminated += 1),
        refusedSockets: () => (counted.refused += 1),
      },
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
    const result = ws.sent.find((m) => m.t === "result" && m.id === id);
    if (!result?.ok) throw new Error(`${cmd.type}: ${result?.error}`);
  }

  /** A storyteller, two seated players and a spectator. */
  async function game(session) {
    const st = await join(session, "storyteller", "st");
    command(st, { type: "addSeats", count: 2 });
    const a = await join(session, "player", "a");
    const b = await join(session, "player", "b");
    const spec = await join(session, "spectator", "spec");
    const seats = views(st).at(-1).view.public.seats;
    command(a, { type: "claimSeat", seat: seats[0] });
    command(b, { type: "claimSeat", seat: seats[1] });
    return { st, a, b, spec, seats };
  }

  it("sends a view only to those who can see something new", async () => {
    start();
    const { st, a, b, spec, seats } = await game("only");
    const before = [st, a, b, spec].map((ws) => views(ws).length);
    // the grimoire is the storytellers' alone
    command(st, {
      type: "addReminder",
      seat: seats[0],
      reminder: { roleId: "custom", text: "poisoned" },
    });
    const after = [st, a, b, spec].map((ws) => views(ws).length);
    // was a view each, the players' and spectator's the same as before but
    // for `version`
    expect(after).toEqual([before[0] + 1, before[1], before[2], before[3]]);

    // a public change still reaches everyone, with the current version
    command(st, { type: "setPronouns", seat: seats[1], pronouns: "she/her" });
    for (const ws of [st, a, b, spec]) {
      const { view } = views(ws).at(-1);
      expect(view.public.seatsById[seats[1]].pronouns).toBe("she/her");
      expect(view.version).toBe(views(st).at(-1).view.version);
    }
  });

  it("gives a socket that joins again its view, even if nothing changed", async () => {
    start();
    const { a } = await game("again");
    const tab = await join("again", "player", "a");
    expect(views(tab)).toHaveLength(1);
    expect(views(tab)[0].view).toEqual(views(a).at(-1).view);
  });

  it("holds views back from a socket that has fallen behind, then sends the latest", async () => {
    start();
    const { st, a, seats } = await game("behind");
    const seen = views(a).length;
    a.bufferedAmount = 2 * 1024 * 1024;
    for (const pronouns of ["he/him", "she/her", "they/them"]) {
      command(st, { type: "setPronouns", seat: seats[0], pronouns });
    }
    expect(views(a)).toHaveLength(seen);
    // it has caught up: its last send was written out
    a.bufferedAmount = 0;
    a.flushes.at(-1)();
    expect(views(a)).toHaveLength(seen + 1);
    expect(views(a).at(-1).view.public.seatsById[seats[0]].pronouns).toBe(
      "they/them",
    );
    // and only once
    a.flushes.at(-1)();
    expect(views(a)).toHaveLength(seen + 1);
  });

  it("terminates a socket that has stopped reading", async () => {
    start();
    const { st, b, seats } = await game("stuck");
    b.bufferedAmount = 9 * 1024 * 1024;
    command(st, { type: "setPronouns", seat: seats[1], pronouns: "xe/xem" });
    expect(b.terminated).toBe(true);
    expect(counted.terminated).toBe(1);
    // everyone else carries on
    expect(views(st).at(-1).view.public.seatsById[seats[1]].pronouns).toBe(
      "xe/xem",
    );
  });

  it("lets a session have only so many spectators", async () => {
    start({ spectators: 2 });
    const st = await join("full", "storyteller", "st");
    await join("full", "spectator", "s1");
    const s2 = await join("full", "spectator", "s2");
    const s3 = await join("full", "spectator", "s3");
    expect(s3.sent[0]).toMatchObject({
      t: "error",
      code: ERROR_CODES.SESSION_FULL,
    });
    expect(s3.closedWith).toBe(CLOSE_CODES.SESSION_FULL);
    // a spectator already in the game comes back, and players still join
    s2.readyState = 3;
    hub.disconnect(s2);
    const again = await join("full", "spectator", "s2");
    expect(views(again)).toHaveLength(1);
    const player = await join("full", "player", "p1");
    expect(views(player)).toHaveLength(1);
    const spectators = views(st)
      .at(-1)
      .view.members.filter((m) => m.kind === "spectator");
    expect(spectators.map((m) => m.id).sort()).toEqual(["s1", "s2"]);
  });

  it("refuses an account's sixth socket as rate limited", async () => {
    start();
    const open = [];
    for (let i = 0; i < 5; i++)
      open.push(await join("tabs", "storyteller", "st"));
    const sixth = connect("tabs", "st");
    expect(sixth.closedWith).toBe(CLOSE_CODES.RATE_LIMITED);
    expect(counted.refused).toBe(1);
    // it never joined, and its close changes nothing
    await hub.message(sixth, JSON.stringify({ t: "join", as: "storyteller" }));
    expect(sixth.sent).toEqual([]);
    hub.disconnect(sixth);
    // one closes: another may open
    open[0].readyState = 3;
    hub.disconnect(open[0]);
    const again = await join("tabs", "storyteller", "st");
    expect(again.closedWith).toBeUndefined();
    expect(views(again)).toHaveLength(1);
  });
});
