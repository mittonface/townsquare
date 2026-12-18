// @vitest-environment node
// Game history (ADR 0002 phase 5): a finished game is written to Postgres
// when the storyteller ends it, once, and never reaches a client.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { createTestDatabase, describeDb } from "../db/helpers.js";
import { startServer } from "../helpers.js";
import { register, startAccountsServer } from "../accounts/helpers.js";

const require = createRequire(import.meta.url);
const { createHistoryWriter } = require("../../../server/history/writer.js");

const cookie = (token) => `__Host-ts_session=${token}`;
const ENDED_AT = 1_700_000_000_000;

/**
 * The hub's timers, run by the test: the vote clock ticks when told to
 * rather than every 500 ms of real time (#160).
 */
function manualTimers() {
  const pending = new Set();
  return {
    setTimeout(fn) {
      const timer = { fn, unref() {} };
      pending.add(timer);
      return timer;
    },
    clearTimeout(timer) {
      pending.delete(timer);
    },
    /** Run every timer due now (all of them). */
    runAll() {
      const due = [...pending];
      pending.clear();
      for (const timer of due) timer.fn();
    },
  };
}

describeDb("game history", () => {
  let db;
  let server;
  const timers = manualTimers();
  beforeAll(async () => {
    db = await createTestDatabase();
    server = await startAccountsServer(db, { server: { timers } });
  });
  afterAll(async () => {
    await server?.stop();
    await db?.drop();
  });

  async function join(session, as, token) {
    const client = await server.connect(session, { cookie: cookie(token) });
    client.send({ t: "join", as });
    const welcome = await client.next((m) => m.t !== "pong");
    if (welcome.t !== "welcome") throw new Error(`join: ${welcome.code}`);
    client.me = welcome.me;
    client.raw = [];
    client.view = (await client.next((m) => m.t === "view")).view;
    return client;
  }

  /** Send a command and wait for its result; must succeed. */
  let nextId = 1;
  async function must(client, command) {
    const id = nextId++;
    client.send({ t: "command", id, command });
    const result = await client.next((m) => m.t === "result" && m.id === id);
    if (!result.ok) throw new Error(`${command.type}: ${result.error}`);
  }

  /** Resolve once `n` games of the live session are in history. */
  async function recorded(session, n = 1) {
    await server.idle();
    const [{ count }] = await query(
      `SELECT count(*)::int FROM games g
           JOIN live_sessions s ON s.id = g.live_session_id WHERE s.name = $1`,
      [session],
    );
    if (count >= n) return;
    throw new Error(`${session}: history was not written`);
  }

  const query = async (sql, params) => (await db.pool.query(sql, params)).rows;

  /** Storyteller, Alice and Bob seated (plus a vacant seat), a spectator. */
  async function scriptedGame(session) {
    const people = {};
    for (const [key, displayName] of [
      ["st", "Story"],
      ["a", "Alice"],
      ["b", "Bob"],
      ["spec", "Watcher"],
    ]) {
      people[key] = await register(server, { displayName });
    }
    const st = await join(session, "storyteller", people.st.token);
    const a = await join(session, "player", people.a.token);
    const b = await join(session, "player", people.b.token);
    const spec = await join(session, "spectator", people.spec.token);
    const clients = [st, a, b, spec];
    for (const c of clients) {
      c.frames = [];
      c.ws.on("message", (data) => c.frames.push(data.toString()));
    }

    await must(st, { type: "addSeats", count: 3 });
    const { view } = await st.next(
      (m) => m.t === "view" && m.view.public.seats.length === 3,
    );
    const seats = view.public.seats;
    await must(a, { type: "claimSeat", seat: seats[0] });
    await must(b, { type: "claimSeat", seat: seats[1] });
    await must(st, {
      type: "assignRole",
      seat: seats[0],
      roleId: "washerwoman",
    });
    await must(st, { type: "assignRole", seat: seats[1], roleId: "imp" });
    await must(st, { type: "assignRole", seat: seats[2], roleId: "chef" });
    // Alice is told she is the chef; she is really the washerwoman
    await must(st, { type: "tellPlayer", member: a.me.id, roleId: "chef" });
    await must(st, {
      type: "nominate",
      nominator: seats[0],
      nominee: seats[1],
    });
    await must(st, { type: "setVotingSpeed", ms: 500 });
    await must(a, { type: "vote", seat: seats[0], value: 1 });
    await must(b, { type: "vote", seat: seats[1], value: 1 });
    // the storyteller raises the hand of a seat nobody holds
    await must(st, { type: "vote", seat: seats[2], value: 1 });
    await must(st, { type: "startVote", countdown: false });
    for (;;) {
      timers.runAll();
      const { view } = await st.next((m) => m.t === "view");
      if (view.public.nomination?.lockedUpTo > 3) break;
    }
    await must(st, { type: "endNomination", at: ENDED_AT, record: true });
    return { people, st, a, b, spec, clients, seats };
  }

  it("writes the game, its participants, votes and ballots in full", async () => {
    const game = await scriptedGame("hrows");
    const { st, people, seats } = game;
    await must(st, { type: "endGame", winner: "good" });
    await recorded("hrows");

    const games = await query(
      "SELECT g.* FROM games g JOIN live_sessions s ON s.id = g.live_session_id WHERE s.name = $1",
      ["hrows"],
    );
    expect(games).toHaveLength(1);
    const [row] = games;
    expect(row).toMatchObject({
      game_number: 1,
      winner: "good",
      edition_id: "tb",
      script_name: "Trouble Brewing",
      script: null,
      started_at: null,
    });
    expect(row.ended_at).toBeInstanceOf(Date);

    const parts = await query(
      "SELECT * FROM game_participants WHERE game_id = $1 ORDER BY name",
      [row.id],
    );
    expect(
      parts.map((p) => ({
        account: p.account_id,
        name: p.name,
        kind: p.kind,
        seat: p.seat_id,
        index: p.seat_index,
        character: p.character,
        told: p.told_character,
        alignment: p.alignment,
        dead: p.is_dead,
        result: p.result,
      })),
    ).toEqual([
      {
        account: people.a.account.id,
        name: "Alice",
        kind: "player",
        seat: seats[0],
        index: 0,
        character: "washerwoman",
        told: "chef",
        alignment: "good",
        dead: false,
        result: "win",
      },
      {
        account: people.b.account.id,
        name: "Bob",
        kind: "player",
        seat: seats[1],
        index: 1,
        character: "imp",
        told: null,
        alignment: "evil",
        dead: false,
        result: "loss",
      },
      {
        account: people.st.account.id,
        name: "Story",
        kind: "storyteller",
        seat: null,
        index: null,
        character: null,
        told: null,
        alignment: null,
        dead: null,
        result: null,
      },
      {
        account: people.spec.account.id,
        name: "Watcher",
        kind: "spectator",
        seat: null,
        index: null,
        character: null,
        told: null,
        alignment: null,
        dead: null,
        result: null,
      },
    ]);

    const [alice, bob] = parts;
    const votes = await query(
      "SELECT * FROM game_votes WHERE game_id = $1 ORDER BY ordinal",
      [row.id],
    );
    expect(votes).toHaveLength(1);
    expect(votes[0]).toMatchObject({
      ordinal: 0,
      day: 0,
      nominator_id: alice.id,
      nominee_id: bob.id,
      kind: "execution",
      count: 3,
      secret: false,
    });
    expect(votes[0].at.getTime()).toBe(ENDED_AT);

    // the vacant seat's hand is in the count but has no ballot
    const ballots = await query(
      "SELECT participant_id, votes FROM game_ballots WHERE game_id = $1 ORDER BY participant_id",
      [row.id],
    );
    expect(ballots).toEqual(
      [
        { participant_id: alice.id, votes: 1 },
        { participant_id: bob.id, votes: 1 },
      ].sort((x, y) => (x.participant_id < y.participant_id ? -1 : 1)),
    );
  });

  it("writes nothing new when the same game is recorded again", async () => {
    const { st } = await scriptedGame("htwice");
    await must(st, { type: "endGame", winner: "evil" });
    await recorded("htwice");
    const counts = async () =>
      (
        await query(
          `SELECT (SELECT count(*) FROM games) AS games,
                  (SELECT count(*) FROM game_participants) AS participants,
                  (SELECT count(*) FROM game_votes) AS votes,
                  (SELECT count(*) FROM game_ballots) AS ballots`,
        )
      )[0];
    const before = await counts();

    // a retry of the very same record, straight to the writer
    const [stored] = await query(
      `SELECT g.id, g.live_session_id, g.game_number, g.winner FROM games g
         JOIN live_sessions s ON s.id = g.live_session_id WHERE s.name = $1`,
      ["htwice"],
    );
    const writer = createHistoryWriter(db.pool);
    const record = {
      gameNumber: stored.game_number,
      winner: stored.winner,
      script: {
        edition: { id: "tb", name: "Trouble Brewing" },
        roles: [],
        customRoles: [],
      },
      participants: [
        {
          member: "x",
          name: "X",
          kind: "player",
          seat: null,
          seatIndex: null,
          character: null,
          toldCharacter: null,
          alignment: null,
          isDead: false,
          result: null,
        },
      ],
      votes: [],
    };
    expect(await writer.write(stored.live_session_id, record)).toEqual({
      written: false,
    });
    expect(
      await Promise.all([
        writer.write(stored.live_session_id, record),
        writer.write(stored.live_session_id, record),
      ]),
    ).toEqual([{ written: false }, { written: false }]);
    expect(await counts()).toEqual(before);
  });

  it("tolerates members whose account is gone", async () => {
    const [{ id: hgoneId }] = await query(
      `INSERT INTO live_sessions (name, state, version)
         VALUES ('hgone', '{}', 1) RETURNING id`,
    );
    const gone = "3f1c2d4e-0000-4000-8000-000000000001";
    const record = {
      gameNumber: 1,
      winner: "evil",
      script: {
        edition: { id: "tb", name: "Trouble Brewing" },
        roles: [],
        customRoles: [],
      },
      participants: [
        {
          member: gone,
          name: "Ghost",
          kind: "player",
          seat: "s1",
          seatIndex: 0,
          character: "imp",
          toldCharacter: null,
          alignment: "evil",
          isDead: false,
          result: "win",
        },
      ],
      votes: [
        {
          day: 1,
          nominatorMember: "someone-removed",
          nomineeMember: gone,
          voterMembers: [gone, "someone-removed", null],
          kind: "execution",
          count: 3,
          majority: 2,
          secret: false,
        },
      ],
    };
    const writer = createHistoryWriter(db.pool);
    expect((await writer.write(hgoneId, record)).written).toBe(true);
    const [p] = await query(
      "SELECT account_id, name FROM game_participants WHERE name = 'Ghost'",
    );
    expect(p.account_id).toBeNull();
    const [v] = await query(
      `SELECT v.nominator_id, v.nominee_id FROM game_votes v
         JOIN games g ON g.id = v.game_id
         JOIN live_sessions s ON s.id = g.live_session_id
        WHERE s.name = 'hgone'`,
    );
    expect(v.nominator_id).toBeNull();
    expect(v.nominee_id).not.toBeNull();
  });

  // #157: one INSERT per row was ~200 round trips for a full game, all on
  // one pooled connection
  it("writes a 20-player game in a fixed number of statements", async () => {
    const [{ id: hbigId }] = await query(
      `INSERT INTO live_sessions (name, state, version)
         VALUES ('hbig', '{}', 1) RETURNING id`,
    );
    const accounts = [];
    for (let i = 0; i < 3; i++) {
      accounts.push((await register(server)).account.id);
    }
    const members = [
      ...accounts,
      ...Array.from({ length: 18 }, (_, i) => `guest${i}`),
    ];
    const record = {
      gameNumber: 1,
      winner: "good",
      script: {
        edition: { id: "tb", name: "Trouble Brewing" },
        roles: [],
        customRoles: [],
      },
      participants: members.map((member, i) => ({
        member,
        name: `P${i}`,
        kind: i === 0 ? "storyteller" : "player",
        seat: i === 0 ? null : `s${i}`,
        seatIndex: i === 0 ? null : i - 1,
        character: i === 0 ? null : "washerwoman",
        toldCharacter: null,
        alignment: i === 0 ? null : "good",
        isDead: i % 3 === 0,
        result: i === 0 ? null : "win",
      })),
      votes: Array.from({ length: 15 }, (_, v) => ({
        day: 1 + Math.floor(v / 3),
        nominatorMember: members[1 + (v % 20)],
        nomineeMember: members[1 + ((v + 1) % 20)],
        // twelve voters, the first counted twice
        voterMembers: [members[1], ...members.slice(1, 12), "nobody"],
        kind: "execution",
        count: 13,
        majority: 10,
        secret: v === 0,
        at: ENDED_AT + v,
      })),
    };
    let statements = 0;
    const counting = {
      async connect() {
        const client = await db.pool.connect();
        const query = client.query;
        client.query = (...args) => {
          statements += 1;
          return query.apply(client, args);
        };
        const release = client.release;
        client.release = (...args) => {
          client.query = query;
          client.release = release;
          return release.apply(client, args);
        };
        return client;
      },
    };
    const writer = createHistoryWriter(counting);
    expect((await writer.write(hbigId, record)).written).toBe(true);
    // BEGIN, the game, participants, votes, ballots, COMMIT
    expect(statements).toBe(6);

    const game = `(SELECT g.id FROM games g JOIN live_sessions s
                     ON s.id = g.live_session_id WHERE s.name = 'hbig')`;
    const participants = await query(
      `SELECT name, account_id, kind, seat_index, is_dead FROM game_participants
        WHERE game_id = ${game} ORDER BY name`,
    );
    expect(participants).toHaveLength(21);
    expect(participants.filter((p) => p.account_id)).toHaveLength(3);
    expect(participants.find((p) => p.name === "P0")).toMatchObject({
      kind: "storyteller",
      seat_index: null,
      is_dead: null,
    });
    const votes = await query(
      `SELECT v.ordinal, n.name AS nominee, v.secret, v.at FROM game_votes v
         JOIN game_participants n ON n.id = v.nominee_id
        WHERE v.game_id = ${game} ORDER BY v.ordinal`,
    );
    expect(votes).toHaveLength(15);
    expect(votes[0]).toMatchObject({ ordinal: 0, nominee: "P2", secret: true });
    expect(votes[14].at.getTime()).toBe(ENDED_AT + 14);
    const ballots = await query(
      `SELECT b.vote_ordinal, p.name, b.votes FROM game_ballots b
         JOIN game_participants p ON p.id = b.participant_id
        WHERE b.game_id = ${game} ORDER BY b.vote_ordinal, p.name`,
    );
    // 11 voters a vote, P1 with two votes; "nobody" has no ballot
    expect(ballots).toHaveLength(15 * 11);
    expect(
      ballots.filter((b) => b.vote_ordinal === 0 && b.name === "P1"),
    ).toEqual([{ vote_ordinal: 0, name: "P1", votes: 2 }]);
  });

  it("records the next game after resetGame as a new game", async () => {
    const { st } = await scriptedGame("hreset");
    await must(st, { type: "endGame", winner: "good" });
    await must(st, { type: "resetGame" });
    await must(st, { type: "endGame", winner: "evil" });
    await recorded("hreset", 2);
    const games = await query(
      `SELECT game_number, winner FROM games g
         JOIN live_sessions s ON s.id = g.live_session_id
        WHERE s.name = $1 ORDER BY game_number`,
      ["hreset"],
    );
    expect(games).toEqual([
      { game_number: 1, winner: "good" },
      { game_number: 2, winner: "evil" },
    ]);
  });

  it("records every chat message as it is sent, and a removal, in game_messages", async () => {
    const { st, a, b, spec, people } = await scriptedGame("hchat");
    await must(a, { type: "sendMessage", channel: "public", text: " hi all " });
    await must(a, {
      type: "sendMessage",
      channel: "neighbour",
      to: b.me.id,
      text: "psst",
    });
    await must(spec, {
      type: "sendMessage",
      channel: "spectators",
      text: "watching",
    });
    await must(st, {
      type: "sendMessage",
      channel: "storyteller",
      to: b.me.id,
      text: "you are the imp",
    });
    await must(st, { type: "deleteMessage", thread: "public", n: 1 });
    const dm = `dm:${[a.me.id, b.me.id].sort().join(":")}`;
    await server.idle();
    const rows = await query(
      `SELECT m.game_number, m.thread, m.ordinal, m.channel,
                m.sender_account_id, m.sender_name, m.sender_kind, m.text,
                m.phase_time, m.phase_number, m.removed_at,
                m.removed_by_account_id
         FROM game_messages m JOIN live_sessions s ON s.id = m.live_session_id
         WHERE s.name = $1 ORDER BY m.thread, m.ordinal`,
      ["hchat"],
    );
    // Ordered by thread, not by time: messages sent in the same millisecond
    // have equal sent_at and no real order across threads (each thread's own
    // order is its ordinal, which is unique and monotonic).
    const base = { game_number: 1, phase_time: "day", phase_number: 0 };
    expect(rows).toEqual([
      {
        ...base,
        thread: dm,
        ordinal: 1,
        channel: "neighbour",
        sender_account_id: people.a.account.id,
        sender_name: "Alice",
        sender_kind: "player",
        text: "psst",
        removed_at: null,
        removed_by_account_id: null,
      },
      {
        ...base,
        thread: "public",
        ordinal: 1,
        channel: "public",
        sender_account_id: people.a.account.id,
        sender_name: "Alice",
        sender_kind: "player",
        text: "hi all", // trimmed by the engine
        removed_at: expect.any(Date),
        removed_by_account_id: people.st.account.id,
      },
      {
        ...base,
        thread: "spectators",
        ordinal: 1,
        channel: "spectators",
        sender_account_id: people.spec.account.id,
        sender_name: "Watcher",
        sender_kind: "spectator",
        text: "watching",
        removed_at: null,
        removed_by_account_id: null,
      },
      {
        ...base,
        thread: `st:${b.me.id}`,
        ordinal: 1,
        channel: "storyteller",
        sender_account_id: people.st.account.id,
        sender_name: "Story",
        sender_kind: "storyteller",
        text: "you are the imp",
        removed_at: null,
        removed_by_account_id: null,
      },
    ]);
    // the live game dropped the removed text; history kept it
    const { view } = await a.next(
      (m) => m.t === "view" && m.view.chat.public?.messages[0]?.removed,
    );
    expect(view.chat.public.messages[0]).toMatchObject({ text: "" });
  });

  it("a reused message number replaces the lost message, and a removal marks one row", async () => {
    const [{ id: hreuseId }] = await query(
      `INSERT INTO live_sessions (name, state, version)
         VALUES ('hreuse', '{}', 1) RETURNING id`,
    );
    const writer = createHistoryWriter(db.pool, { now: () => ENDED_AT });
    const message = (text) => ({
      gameNumber: 1,
      thread: "public",
      channel: "public",
      players: [],
      n: 1,
      from: "not-an-account",
      name: "Zed",
      kind: "player",
      text,
      phase: { time: "day", number: 1 },
    });
    expect(await writer.chatMessage(hreuseId, message("lost"))).toEqual({
      written: true,
    });
    await writer.chatMessageRemoved(hreuseId, {
      gameNumber: 1,
      thread: "public",
      n: 1,
      by: "not-an-account",
    });
    // the server lost its write and the game reused n = 1
    expect(await writer.chatMessage(hreuseId, message("kept"))).toEqual({
      written: true,
    });
    const select = () =>
      query(
        `SELECT m.text, m.removed_at FROM game_messages m
           JOIN live_sessions s ON s.id = m.live_session_id
         WHERE s.name = 'hreuse'`,
      );
    expect(await select()).toEqual([{ text: "kept", removed_at: null }]);
    expect(
      await writer.chatMessageRemoved(hreuseId, {
        gameNumber: 1,
        thread: "public",
        n: 1,
        by: "not-an-account",
      }),
    ).toEqual({ written: true });
    expect(await select()).toEqual([
      { text: "kept", removed_at: new Date(ENDED_AT) },
    ]);
  });

  it("never sends the record, or anyone's character, to a client", async () => {
    const { st, a, b, spec, clients } = await scriptedGame("hleak");
    await must(st, { type: "endGame", winner: "good" });
    // anything sent to them after it has arrived once their pong has
    await Promise.all(
      [a, b, spec].map((c) => {
        c.send({ t: "ping" });
        return c.next((m) => m.t === "pong");
      }),
    );
    for (const client of [a, b, spec]) {
      const text = client.frames.join("\n");
      expect(text).not.toContain("gameEnded");
      expect(text).not.toContain("participants");
      expect(text).not.toContain("toldCharacter");
      for (const frame of client.frames) {
        const message = JSON.parse(frame);
        if (message.t === "effect")
          expect(message.effect.type).not.toBe("gameEnded");
        // the grimoire (every character) is the storyteller's alone
        if (message.t === "view") expect(message.view.grimoire).toBeNull();
      }
    }
    // everyone, Alice and Bob too, learns who won
    const last = JSON.parse(
      spec.frames.filter((f) => f.includes('"view"')).pop(),
    );
    expect(last.view.public.result).toEqual({ winner: "good" });
    expect(clients).toHaveLength(4);
  });
});

describe("a history write that fails", () => {
  it("leaves the game playable and is logged and counted", async () => {
    const errors = [];
    let attempts = 0;
    const server = await startServer({
      history: {
        write: async () => {
          attempts += 1;
          throw new Error("database down");
        },
      },
      logger: {
        debug() {},
        info() {},
        warn() {},
        error: (msg, fields) => errors.push({ msg, fields }),
      },
    });
    try {
      const st = await server.connect("fail", {
        cookie: server.accounts.create("St").cookie,
      });
      st.send({ t: "join", as: "storyteller" });
      await st.next((m) => m.t === "welcome");
      await st.next((m) => m.t === "view");
      const send = async (command) => {
        st.send({ t: "command", id: command.type, command });
        return st.next((m) => m.t === "result" && m.id === command.type);
      };
      expect((await send({ type: "addSeats", count: 1 })).ok).toBe(true);
      expect((await send({ type: "endGame", winner: "good" })).ok).toBe(true);
      await server.idle();
      expect(attempts).toBe(1);
      expect(errors.map((e) => e.msg)).toContain("writing game history failed");
      // still playable: reset and carry on
      expect((await send({ type: "resetGame" })).ok).toBe(true);
      expect((await send({ type: "addSeats", count: 1 })).ok).toBe(true);
    } finally {
      await server.stop();
    }
  });
});

describe("without a database", () => {
  it("skips history and logs at debug level", async () => {
    const debug = [];
    const server = await startServer({
      logger: {
        debug: (msg) => debug.push(msg),
        info() {},
        warn() {},
        error() {},
      },
    });
    try {
      const st = await server.connect("nodb", {
        cookie: server.accounts.create("St").cookie,
      });
      st.send({ t: "join", as: "storyteller" });
      await st.next((m) => m.t === "welcome");
      await st.next((m) => m.t === "view");
      st.send({
        t: "command",
        id: 1,
        command: { type: "endGame", winner: "evil" },
      });
      const result = await st.next((m) => m.t === "result");
      expect(result.ok).toBe(true);
      expect(debug).toContain("game history not recorded: no database");
    } finally {
      await server.stop();
    }
  });
});
