// The bot sandbox (#248) over /v2: only an allow-listed account creates a
// sandbox game; only its storyteller drives the bots, through the same
// engine commands a player sends; "view as" a bot is impossible anywhere
// else; sandbox games stay out of history.
import { afterEach, describe, expect, it } from "vitest";
import { testAccounts } from "../helpers";
import { startV2Server } from "./helpers";

let srv;
let owner;
let other;
let nextId = 1;

/** A server where only `owner` is allow-listed. */
async function start(options = {}) {
  const accounts = testAccounts();
  owner = accounts.create("Owner");
  other = accounts.create("Other");
  srv = await startV2Server({
    accounts,
    sandboxAccounts: [owner.id],
    ...options,
  });
}
afterEach(() => srv?.stop());

/** Join `session` as `as`, sending `sandbox: true` when asked. */
async function join(session, as, account, { sandbox = false } = {}) {
  const client = await srv.connect(session, account);
  client.send(sandbox ? { t: "join", as, sandbox: true } : { t: "join", as });
  const first = await client.next((m) => m.t !== "pong");
  if (first.t !== "welcome") {
    return Object.assign(client, { refused: first });
  }
  client.me = first.me;
  await client.next((m) => m.t === "view");
  return client;
}

/** Send a sandbox action; resolves with its result. */
async function act(client, action) {
  const id = `sb${nextId++}`;
  client.send({ t: "sandbox", id, action });
  return client.next((m) => m.t === "result" && m.id === id);
}

async function must(client, action) {
  const result = await act(client, action);
  if (!result.ok) throw new Error(`${action.kind} refused: ${result.error}`);
  await client.settled();
  return client.view;
}

const bots = (view) => view.members.filter((m) => m.bot);
const botAction = (bot, command) => ({ kind: "command", bot, command });

/** A sandbox game with `n` bots seated in `n` seats. */
async function seatedSandbox(session, n) {
  const st = await join(session, "storyteller", owner, { sandbox: true });
  await st.must({ type: "setSeatCount", count: n });
  let view = await must(st, { kind: "addBots", count: n });
  const ids = bots(view).map((b) => b.id);
  for (const [i, bot] of ids.entries()) {
    view = await must(
      st,
      botAction(bot, { type: "claimSeat", seat: view.public.seats[i] }),
    );
  }
  return { st, ids, seats: view.public.seats };
}

describe("creating a sandbox game", () => {
  it("is refused for an account that isn't allow-listed", async () => {
    await start();
    const client = await join("sbx1", "storyteller", other, { sandbox: true });
    expect(client.refused).toMatchObject({
      t: "error",
      code: "sandbox_not_allowed",
    });
    expect((await client.closed).code).toBe(4009);
    // and nothing was created
    const player = await join("sbx1", "player", owner);
    expect(player.refused).toMatchObject({ code: "no_session" });
  });

  it("is refused for everyone when nobody is allow-listed (the default)", async () => {
    await start({ sandboxAccounts: undefined });
    const client = await join("sbx2", "storyteller", owner, { sandbox: true });
    expect(client.refused).toMatchObject({ code: "sandbox_not_allowed" });
  });

  it("marks the game a sandbox for an allow-listed account", async () => {
    await start();
    const st = await join("sbx3", "storyteller", owner, { sandbox: true });
    expect(st.view.public.sandbox).toBe(true);
    const normal = await join("sbx4", "storyteller", owner);
    expect(normal.view.public.sandbox).toBe(false);
  });

  it("never turns an existing normal game into a sandbox", async () => {
    await start();
    const st = await join("sbx5", "storyteller", owner);
    await st.close();
    const again = await join("sbx5", "storyteller", owner, { sandbox: true });
    expect(again.view.public.sandbox).toBe(false);
    expect((await act(again, { kind: "addBots", count: 1 })).ok).toBe(false);
  });
});

describe("outside a sandbox game", () => {
  it("refuses every sandbox action, even from an allow-listed storyteller", async () => {
    await start();
    const st = await join("norm1", "storyteller", owner);
    const player = await join("norm1", "player", other);
    await st.must({ type: "setSeatCount", count: 2 });
    for (const action of [
      { kind: "addBots", count: 1 },
      { kind: "viewAs", bot: player.me.id },
      { kind: "viewAs", bot: null },
      botAction(player.me.id, { type: "claimSeat", seat: null }),
      { kind: "connect", bot: player.me.id, connected: false },
      { kind: "remove", bot: player.me.id },
    ]) {
      const result = await act(st, action);
      expect(result, action.kind).toMatchObject({
        ok: false,
        error: "not a sandbox game",
      });
    }
    await st.settled();
    // nothing changed and nobody saw anyone else's view
    expect(st.view.members).toHaveLength(2);
    expect(st.view.grimoire).not.toBeNull();
    expect(st.raw.some((f) => f.includes('"viewingAs"'))).toBe(false);
  });
});

describe("in a sandbox game", () => {
  it("refuses players and non-allow-listed storytellers", async () => {
    await start();
    const st = await join("sb1", "storyteller", owner, { sandbox: true });
    await must(st, { kind: "addBots", count: 1 });
    const bot = bots(st.view)[0].id;
    const player = await join("sb1", "player", other);
    for (const action of [
      { kind: "addBots", count: 1 },
      { kind: "viewAs", bot },
      botAction(bot, { type: "claimSeat", seat: null }),
    ]) {
      expect((await act(player, action)).ok, action.kind).toBe(false);
    }
    expect(player.raw.some((f) => f.includes('"viewingAs"'))).toBe(false);
  });

  it("refuses an allow-listed player who isn't a storyteller", async () => {
    const accounts = testAccounts();
    owner = accounts.create("Owner");
    other = accounts.create("Other");
    srv = await startV2Server({
      accounts,
      sandboxAccounts: [owner.id, other.id],
    });
    const st = await join("sb2", "storyteller", owner, { sandbox: true });
    await must(st, { kind: "addBots", count: 1 });
    const player = await join("sb2", "player", other);
    const result = await act(player, {
      kind: "viewAs",
      bot: bots(st.view)[0].id,
    });
    expect(result).toMatchObject({
      ok: false,
      error: "only the storyteller drives the bots",
    });
  });

  it("adds named bots with built-in avatars, up to a full table", async () => {
    await start();
    const st = await join("sb3", "storyteller", owner, { sandbox: true });
    const view = await must(st, { kind: "addBots", count: 8 });
    const added = bots(view);
    expect(added.map((b) => b.name)).toEqual(
      Array.from({ length: 8 }, (_, i) => `Bot ${i + 1}`),
    );
    for (const b of added) {
      expect(b).toMatchObject({ kind: "player", connected: true, bot: true });
      expect(b.avatar.src).toMatch(/^\/static\/avatars\/[a-z]+\.svg$/);
    }
    // varied pronouns, some bots without (#307)
    expect(added.slice(0, 4).map((b) => b.pronouns)).toEqual([
      "she/her",
      "he/him",
      "they/them",
      undefined,
    ]);
    expect((await act(st, { kind: "addBots", count: 13 })).ok).toBe(false);
    expect((await act(st, { kind: "addBots", count: 12 })).ok).toBe(true);
  });

  it("only puppets bots, never a real member", async () => {
    await start();
    const st = await join("sb4", "storyteller", owner, { sandbox: true });
    await st.must({ type: "setSeatCount", count: 2 });
    const player = await join("sb4", "player", other);
    for (const action of [
      botAction(player.me.id, { type: "claimSeat", seat: null }),
      botAction(st.me.id, { type: "setPhase", time: "night" }),
      { kind: "viewAs", bot: player.me.id },
      { kind: "viewAs", bot: st.me.id },
      { kind: "connect", bot: player.me.id, connected: false },
      { kind: "remove", bot: player.me.id },
    ]) {
      expect(await act(st, action), action.kind).toMatchObject({
        ok: false,
      });
    }
    await st.settled();
    expect(st.view.members).toHaveLength(2);
    expect(st.raw.some((f) => f.includes('"viewingAs"'))).toBe(false);
  });

  it("applies a bot's commands with a player's permissions", async () => {
    await start();
    const { st, ids, seats } = await seatedSandbox("sb5", 2);
    // a player can't set someone dead, or vote for another seat
    const dead = await act(
      st,
      botAction(ids[0], { type: "setDead", seat: seats[1], isDead: true }),
    );
    expect(dead.ok).toBe(false);
    await st.must({ type: "nominate", nominator: seats[0], nominee: seats[1] });
    const other = await act(
      st,
      botAction(ids[0], { type: "vote", seat: seats[1], value: 1 }),
    );
    expect(other.ok).toBe(false);
    const own = await act(
      st,
      botAction(ids[0], { type: "vote", seat: seats[0], value: 1 }),
    );
    expect(own.ok).toBe(true);
    const hand = await act(
      st,
      botAction(ids[1], { type: "raiseHand", seat: seats[1], raised: true }),
    );
    expect(hand.ok).toBe(true);
    await st.settled();
    expect(st.view.ballots.votes[seats[0]]).toBe(1);
    // during a nomination a raised hand is the seat's vote (#291)
    expect(st.view.ballots.votes[seats[1]]).toBe(1);
    expect(st.view.public.seatsById[seats[1]].handRaised).toBe(false);
  });

  it("runs a nomination with mixed bot votes to its outcome", async () => {
    const timers = manualTimers();
    await start({ timers });
    const { st, ids, seats } = await seatedSandbox("sb6", 8);
    await st.must({ type: "nominate", nominator: seats[0], nominee: seats[1] });
    await st.must({ type: "setVotingSpeed", ms: 500 });
    // five yes, three no
    for (const [i, bot] of ids.entries()) {
      await must(
        st,
        botAction(bot, { type: "vote", seat: seats[i], value: i < 5 ? 1 : 0 }),
      );
    }
    await st.must({ type: "startVote", countdown: false });
    for (let i = 0; i < 8; i++) timers.fire(500);
    await st.viewWhere((v) => v.public.nomination?.inProgress === false);
    const ended = await st.must({ type: "endNomination" });
    const [record] = ended.grimoire.voteHistory;
    expect(record.count).toBe(5);
    expect(Object.values(record.votes).filter((v) => v === 1)).toHaveLength(5);
  });

  it("disconnects, reconnects and removes bots", async () => {
    await start();
    const st = await join("sb7", "storyteller", owner, { sandbox: true });
    let view = await must(st, { kind: "addBots", count: 1 });
    const bot = bots(view)[0].id;
    view = await must(st, { kind: "connect", bot, connected: false });
    expect(view.members.find((m) => m.id === bot).connected).toBe(false);
    view = await must(st, { kind: "connect", bot, connected: true });
    expect(view.members.find((m) => m.id === bot).connected).toBe(true);
    view = await must(st, { kind: "remove", bot });
    expect(bots(view)).toEqual([]);
  });

  it("keeps each bot's chat to the chat rate limit", async () => {
    await start({ chatRateLimit: { burst: 1, perSecond: 0.001 } });
    const st = await join("sb8", "storyteller", owner, { sandbox: true });
    await must(st, { kind: "addBots", count: 1 });
    const bot = bots(st.view)[0].id;
    const say = (text) =>
      act(st, botAction(bot, { type: "sendMessage", channel: "public", text }));
    expect((await say("hello")).ok).toBe(true);
    expect((await say("again")).ok).toBe(false);
  });
});

describe("viewing as a bot", () => {
  it("sends the storyteller exactly the bot's view, labelled, until they switch back", async () => {
    await start();
    const { st, ids, seats } = await seatedSandbox("va1", 3);
    await st.must({ type: "assignRole", seat: seats[0], roleId: "imp" });
    await st.must({ type: "assignRole", seat: seats[1], roleId: "chef" });
    // the storyteller's own view has the grimoire
    expect(st.view.grimoire.roles[seats[0]].roleId).toBe("imp");

    st.send({
      t: "sandbox",
      id: "va",
      action: { kind: "viewAs", bot: ids[1] },
    });
    const asBot = await st.next((m) => m.t === "view" && m.viewingAs);
    expect(asBot.viewingAs).toBe(ids[1]);
    expect(asBot.view.me.id).toBe(ids[1]);
    expect(asBot.view.grimoire).toBeNull();
    expect(asBot.view.notebook).toMatchObject({});
    expect(
      await st.next((m) => m.t === "result" && m.id === "va"),
    ).toMatchObject({ ok: true });

    // later changes keep coming as the bot's view
    await must(
      st,
      botAction(ids[1], { type: "raiseHand", seat: seats[1], raised: true }),
    );
    const latest = JSON.parse(
      st.raw.findLast((f) => f.startsWith('{"t":"view"')),
    );
    expect(latest.viewingAs).toBe(ids[1]);
    expect(latest.view.me.id).toBe(ids[1]);
    expect(latest.view.public.seatsById[seats[1]].handRaised).toBe(true);

    // and back to their own
    const own = await must(st, { kind: "viewAs", bot: null });
    expect(own.me.id).toBe(st.me.id);
    expect(own.grimoire.roles[seats[0]].roleId).toBe("imp");
    const back = JSON.parse(
      st.raw.findLast((f) => f.startsWith('{"t":"view"')),
    );
    expect(back.viewingAs).toBeUndefined();
  });

  it("ends when the bot leaves the game", async () => {
    await start();
    const st = await join("va2", "storyteller", owner, { sandbox: true });
    await must(st, { kind: "addBots", count: 1 });
    const bot = bots(st.view)[0].id;
    await must(st, { kind: "viewAs", bot });
    expect(st.view.me.id).toBe(bot);
    const view = await must(st, { kind: "remove", bot });
    expect(view.me.id).toBe(st.me.id);
    expect(view.grimoire).not.toBeNull();
  });

  it("never reaches the storyteller's other sockets or anyone else", async () => {
    await start();
    const st = await join("va3", "storyteller", owner, { sandbox: true });
    const tab = await join("va3", "storyteller", owner);
    const player = await join("va3", "player", other);
    await must(st, { kind: "addBots", count: 1 });
    const bot = bots(st.view)[0].id;
    await must(st, { kind: "viewAs", bot });
    await must(
      st,
      botAction(bot, { type: "sendMessage", channel: "public", text: "hi" }),
    );
    await tab.settled();
    await player.settled();
    expect(tab.view.me.id).toBe(owner.id);
    expect(player.view.me.id).toBe(other.id);
    for (const c of [tab, player]) {
      expect(c.raw.some((f) => f.includes('"viewingAs"'))).toBe(false);
    }
  });
});

describe("history", () => {
  it("records a normal game's end and chat, and never a sandbox game's", async () => {
    const written = [];
    const history = {
      write: async (session) => {
        written.push(["game", session]);
        return { written: true };
      },
      chatMessage: async (session) => written.push(["chat", session]),
      chatMessageRemoved: async () => {},
    };
    await start({ history });
    for (const [session, sandbox] of [
      ["hnorm", false],
      ["hsand", true],
    ]) {
      const st = await join(session, "storyteller", owner, { sandbox });
      await st.must({ type: "sendMessage", channel: "public", text: "hi" });
      await st.must({ type: "endGame", winner: "good" });
    }
    await srv.server.flush?.();
    await new Promise((r) => setTimeout(r, 50));
    // under the normal game's row id (#281), the same for both
    const [[, key]] = written;
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    expect(written).toEqual([
      ["chat", key],
      ["game", key],
    ]);
  });
});

function manualTimers() {
  const pending = new Map();
  let next = 1;
  return {
    setTimeout(fn, ms) {
      const id = next++;
      pending.set(id, { fn, ms });
      return id;
    },
    clearTimeout(id) {
      pending.delete(id);
    },
    fire(ms) {
      for (const [id, t] of [...pending]) {
        if (t.ms !== ms) continue;
        pending.delete(id);
        t.fn();
      }
    },
  };
}
