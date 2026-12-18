// @vitest-environment node
// Text chat over /v2 (#112): messages go through the normal command path,
// each client receives only the threads it may read (checked on every frame
// it received), the chat effects reach history and never a client, and each
// member has a chat rate limit of their own.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { seatedGame, startV2Server } from "./helpers";

const require = createRequire(import.meta.url);
const { CHAT_RATE_LIMITED } = require("../../../server/v2.js");

const wire = (client) => client.raw.join("\n");

describe("chat visibility on the wire", () => {
  let srv;
  let game;
  const recorded = [];

  beforeAll(async () => {
    srv = await startV2Server({
      history: {
        write: async () => ({ written: true }),
        chatMessage: async (session, record) => {
          recorded.push(["sent", session, record]);
          return { written: true };
        },
        chatMessageRemoved: async (session, record) => {
          recorded.push(["removed", session, record]);
          return { written: true };
        },
      },
    });
    game = await seatedGame(srv, "chatwire");
    const { st, a, b, spec } = game;
    // c sits two seats from a, past an empty seat: a - b - c - (empty) - a
    const c = await srv.join("chatwire", "player", { name: "Cara" });
    const v = await st.must({ type: "addSeats", count: 2 });
    await c.must({ type: "claimSeat", seat: v.public.seats[2] });
    game.c = c;

    await spec.must({
      type: "sendMessage",
      channel: "spectators",
      text: "CHAT-SPEC-room",
    });
    await a.must({
      type: "sendMessage",
      channel: "neighbour",
      to: b.me.id,
      text: "CHAT-DM-ab",
    });
    await b.must({
      type: "sendMessage",
      channel: "storyteller",
      text: "CHAT-ST-b",
    });
    await st.must({
      type: "sendMessage",
      channel: "public",
      text: "CHAT-PUBLIC",
    });
    const last = await st.must({
      type: "deleteMessage",
      thread: "spectators",
      n: 1,
    });
    await Promise.all(
      [st, a, b, c, spec].map((client) => client.viewAt(last.version)),
    );
  });
  afterAll(() => srv.stop());

  it("a player DMing across the table, or past an empty seat, is refused", async () => {
    const { a, c } = game;
    const result = await a.command({
      type: "sendMessage",
      channel: "neighbour",
      to: c.me.id,
      text: "x",
    });
    expect(result).toMatchObject({ ok: false });
  });

  it("players get the public chat, and only their own private threads", () => {
    const { a, b, c, spec } = game;
    expect(Object.keys(a.view.chat).sort()).toEqual([
      `dm:${[a.me.id, b.me.id].sort().join(":")}`,
      "public",
    ]);
    expect(wire(a)).toContain("CHAT-DM-ab");
    expect(wire(b)).toContain("CHAT-ST-b");
    for (const [client, hidden] of [
      [a, ["CHAT-SPEC", "CHAT-ST-b", '"spectators"', spec.me.id]],
      [b, ["CHAT-SPEC", '"spectators"', spec.me.id]],
      [c, ["CHAT-SPEC", "CHAT-DM", "CHAT-ST", '"spectators"', spec.me.id]],
    ]) {
      const all = wire(client);
      expect(all).toContain("CHAT-PUBLIC");
      for (const secret of hidden) expect(all).not.toContain(secret);
    }
  });

  it("spectators get the public chat and their room, no private thread", () => {
    const all = wire(game.spec);
    expect(all).toContain("CHAT-SPEC-room");
    expect(all).toContain("CHAT-PUBLIC");
    expect(all).not.toContain("CHAT-DM");
    expect(all).not.toContain("CHAT-ST");
    // the removed message is a tombstone now
    expect(game.spec.view.chat.spectators.messages[0]).toMatchObject({
      removed: true,
      text: "",
    });
  });

  it("storytellers read every thread", () => {
    expect(Object.keys(game.st.view.chat)).toHaveLength(4);
  });

  it("hands every message and removal to history, and no chat effect to a client", () => {
    // under the session's row id, not its name (#281)
    const key = recorded[0][1];
    expect(key).toMatch(/^[0-9a-f-]{36}$/);
    expect(
      recorded.map(([kind, session, r]) => [kind, session, r.thread]),
    ).toEqual([
      ["sent", key, "spectators"],
      ["sent", key, `dm:${[game.a.me.id, game.b.me.id].sort().join(":")}`],
      ["sent", key, `st:${game.b.me.id}`],
      ["sent", key, "public"],
      ["removed", key, "spectators"],
    ]);
    expect(recorded[0][2]).toMatchObject({
      from: game.spec.me.id,
      kind: "spectator",
      text: "CHAT-SPEC-room",
    });
    for (const client of [game.st, game.a, game.b, game.c, game.spec]) {
      expect(wire(client)).not.toMatch(/"chatMessage(Removed)?"/);
    }
  });
});

describe("chat rate limit", () => {
  let srv;
  // the buckets refill by this clock, so the test needn't wait (#160)
  let t = 1_000_000;
  beforeAll(async () => {
    srv = await startV2Server({
      chatRateLimit: { burst: 3, perSecond: 2 },
      now: () => t,
    });
  });
  afterAll(() => srv.stop());

  const say = (client, text) =>
    client.command({ type: "sendMessage", channel: "public", text });

  it("refuses a member's messages past the limit, without closing the socket", async () => {
    const { st, a, b } = await seatedGame(srv, "chatrate");
    for (const text of ["1", "2", "3"]) {
      expect((await say(a, text)).ok).toBe(true);
    }
    expect(await say(a, "4")).toMatchObject({
      ok: false,
      error: CHAT_RATE_LIMITED,
    });
    // other commands and other members are unaffected
    expect(
      (
        await a.command({
          type: "raiseHand",
          seat: a.view.public.seats[0],
          raised: true,
        })
      ).ok,
    ).toBe(true);
    expect((await say(b, "mine")).ok).toBe(true);
    expect((await say(st, "and mine")).ok).toBe(true);
    // it refills
    t += 600;
    expect((await say(a, "5")).ok).toBe(true);
    expect(st.view.chat.public.messages.map((m) => m.text)).not.toContain("4");
  });

  it("is per member: a second socket shares it", async () => {
    const st = await srv.join("chatrate2", "storyteller");
    const again = await srv.join("chatrate2", "storyteller", {
      account: st.member,
    });
    expect((await say(st, "1")).ok).toBe(true);
    expect((await say(again, "2")).ok).toBe(true);
    expect((await say(st, "3")).ok).toBe(true);
    expect(await say(again, "4")).toMatchObject({ ok: false });
  });
});
