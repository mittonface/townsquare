// @vitest-environment node
// Voice over the /v2 protocol (#38): the voiceToken request, the voice lists
// in each view, and removal from the LiveKit room when someone's role
// changes. LiveKit is replaced by a fake RoomService; tokens are real JWTs.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { drain, seatedGame, startV2Server } from "./helpers";

const require = createRequire(import.meta.url);
const { createVoice } = require("../../../server/voice/index.js");
const { TokenVerifier } = require("livekit-server-sdk");

const KEY = "devkey";
const SECRET = "a-secret-that-is-long-enough-for-hs256";
const URL = "ws://livekit.test:7880";

let nextId = 1;
/** Ask for a voice token; resolves with the answer. */
async function voiceToken(client) {
  const id = `v${nextId++}`;
  client.send({ t: "voiceToken", id });
  return client.next((m) => m.t === "voiceToken" && m.id === id);
}

const claims = (token) => new TokenVerifier(KEY, SECRET).verify(token);

describe("voice off (no LiveKit configured)", () => {
  let srv;
  beforeAll(async () => (srv = await startV2Server()));
  afterAll(() => srv.stop());

  it("says so in the welcome and refuses tokens", async () => {
    const st = await srv.connect("off");
    st.send({ t: "join", as: "storyteller" });
    const welcome = await st.next((m) => m.t === "welcome");
    expect(welcome.voice).toBe(false);
    await st.next((m) => m.t === "view");
    expect(await voiceToken(st)).toMatchObject({
      ok: false,
      error: "voice_disabled",
    });
  });
});

describe("voice on", () => {
  let srv;
  let game;
  let rooms;

  beforeAll(async () => {
    rooms = {
      removeParticipant: vi.fn(async () => {}),
      updateParticipant: vi.fn(async () => ({})),
    };
    srv = await startV2Server({
      voice: { url: URL, apiKey: KEY, apiSecret: SECRET },
      voiceClient: createVoice({
        url: URL,
        apiKey: KEY,
        apiSecret: SECRET,
        roomService: rooms,
      }),
    });
    game = await seatedGame(srv, "voice");
  });
  afterAll(() => srv.stop());

  it("needs a joined member", async () => {
    const lurker = await srv.connect("voice");
    expect(await voiceToken(lurker)).toMatchObject({
      ok: false,
      error: "not_joined",
    });
  });

  it("is announced in the welcome", async () => {
    const c = await srv.connect("voicehello");
    c.send({ t: "join", as: "storyteller" });
    expect((await c.next((m) => m.t === "welcome")).voice).toBe(true);
  });

  it("gives a player a speaking token for the session's room, as their member id", async () => {
    const { a } = game;
    const reply = await voiceToken(a);
    expect(reply).toMatchObject({ ok: true, url: URL, identity: a.me.id });
    const c = await claims(reply.token);
    expect(c.sub).toBe(a.me.id);
    expect(c.video).toMatchObject({
      room: "voice",
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
    });
    expect(c.video.hidden ?? false).toBe(false);
    expect(a.view.voice).toMatchObject({
      identity: a.me.id,
      canPublish: true,
    });
  });

  it("gives a storyteller a speaking token", async () => {
    const reply = await voiceToken(game.st);
    expect((await claims(reply.token)).video.canPublish).toBe(true);
  });

  it("gives a spectator a hidden, listen-only token under a new random id, announced in the views first", async () => {
    const { a, spec } = game;
    // no listener id until they join voice: nobody's list holds one
    expect(spec.view.voice.identity).toBeNull();
    expect(a.view.voice.hearers.some((id) => id.startsWith("listener:"))).toBe(
      false,
    );
    const reply = await voiceToken(spec);
    expect(reply.ok).toBe(true);
    expect(reply.identity).toMatch(/^listener:[A-Za-z0-9_-]{16}$/);
    // the view naming it reached the spectator before the token
    const frames = spec.raw.map((text) => JSON.parse(text));
    const viewAt = frames.findIndex(
      (m) => m.t === "view" && m.view.voice?.identity === reply.identity,
    );
    const tokenAt = frames.findIndex(
      (m) => m.t === "voiceToken" && m.token === reply.token,
    );
    expect(viewAt).toBeGreaterThanOrEqual(0);
    expect(viewAt).toBeLessThan(tokenAt);
    // asking again keeps it
    expect((await voiceToken(spec)).identity).toBe(reply.identity);
    expect(reply.identity).not.toContain(spec.me.id);
    const c = await claims(reply.token);
    expect(c.sub).toBe(reply.identity);
    expect(c.name ?? "").toBe("");
    expect(c.video).toMatchObject({
      room: "voice",
      canPublish: false,
      canSubscribe: true,
      hidden: true,
    });
    expect(spec.view.voice).toEqual({
      identity: reply.identity,
      canPublish: false,
      hearers: [],
      hearing: [game.a.me.id, game.b.me.id, game.st.me.id].sort(),
      // watches every camera by day, never publishes one (#129)
      canPublishVideo: false,
      viewers: [],
      seeing: [game.a.me.id, game.b.me.id, game.st.me.id].sort(),
      // no hidden Wraith connection (#395)
      peek: null,
    });
  });

  it("lets players' allow lists hold the listener id, never the spectator", async () => {
    const { a, spec } = game;
    const listener = spec.view.voice.identity;
    expect(a.view.voice.hearers).toContain(listener);
    const wire = a.raw.join("\n");
    expect(wire).not.toContain(spec.me.id);
    expect(wire).not.toContain("SPEC-NAME");
  });

  it("sends tokens only to whoever asked", async () => {
    const { st, a, b, spec } = game;
    const tokens = [];
    for (const c of [st, a, b, spec]) tokens.push((await voiceToken(c)).token);
    await Promise.all([st, a, b, spec].map((c) => c.settled()));
    for (const c of [st, a, b, spec]) {
      const mine = c.raw
        .map((text) => JSON.parse(text))
        .filter((m) => m.t === "voiceToken" && m.ok)
        .map((m) => m.token);
      const others = tokens.filter((t) => !mine.includes(t));
      const wire = c.raw.join("\n");
      for (const t of others) expect(wire).not.toContain(t);
    }
  });

  it("follows conversations: a private chat leaves the square out of its allow lists", async () => {
    const { st, a, b } = game;
    await st.must({ type: "startConversation", with: [a.me.id] });
    const view = await a.viewWhere((v) => v.conversations.invites.length > 0);
    await a.must({
      type: "respondToInvite",
      invite: view.conversations.invites[0].id,
      accept: true,
    });
    const av = await a.viewWhere((v) => v.voice.hearers.length === 1);
    expect(av.voice.hearers).toEqual([st.me.id]);
    expect(av.voice.hearing).toEqual([st.me.id]);
    const bv = await b.viewWhere((v) => !v.voice.hearing.includes(a.me.id));
    expect(bv.voice.hearing).toEqual([]);
    await a.must({ type: "leaveConversation" });
  });

  it("retires a spectator's id when they move: removed from the room, and the next token is a new id", async () => {
    const { st, a, spec } = game;
    const old = (await voiceToken(spec)).identity;
    await st.must({ type: "startConversation", with: [a.me.id] });
    const view = await a.viewWhere((v) => v.conversations.invites.length > 0);
    await a.must({
      type: "respondToInvite",
      invite: view.conversations.invites[0].id,
      accept: true,
    });
    rooms.removeParticipant.mockClear();
    await spec.must({
      type: "enterConversation",
      conversation: Object.keys(view.conversations.byId)[0],
    });
    await vi.waitFor(() =>
      expect(rooms.removeParticipant).toHaveBeenCalledWith("voice", old),
    );
    const moved = await spec.viewWhere((v) => v.voice.identity === null);
    expect(moved.voice.hearing).toEqual([a.me.id, st.me.id].sort());
    const fresh = await voiceToken(spec);
    expect(fresh.identity).not.toBe(old);
    const av = await a.viewWhere((v) =>
      v.voice.hearers.includes(fresh.identity),
    );
    expect(av.voice.hearers).not.toContain(old);
    // back to the square for the next tests
    await spec.must({ type: "leaveConversation" });
    await st.must({ type: "leaveConversation" });
    await a.viewWhere((v) => Object.keys(v.conversations.byId).length === 0);
  });

  it("follows public rooms (#125): everyone listed there hears each other; a spectator only listens, unseen", async () => {
    const { st, a, b, spec } = game;
    for (const c of [a, b, spec, st]) {
      await c.must({ type: "enterRoom", room: "tower" });
    }
    const av = await a.viewWhere(
      (v) => Object.keys(v.roomOccupants).length === 3,
    );
    expect(av.voice.hearing).toEqual([b.me.id, st.me.id].sort());
    expect(av.roomOccupants).toEqual({
      [a.me.id]: "tower",
      [b.me.id]: "tower",
      [st.me.id]: "tower",
    });
    const sv = await st.viewWhere(
      (v) => Object.keys(v.roomOccupants).length === 4,
    );
    expect(sv.voice.hearing).toEqual([a.me.id, b.me.id].sort());
    // the spectator: listen-only and hidden in LiveKit, allowed by the room
    const reply = await voiceToken(spec);
    const c = await claims(reply.token);
    expect(c.video).toMatchObject({ canPublish: false, hidden: true });
    const withListener = await a.viewWhere((v) =>
      v.voice.hearers.includes(reply.identity),
    );
    expect(JSON.stringify(withListener)).not.toContain(spec.me.id);
    const specView = await spec.viewWhere(
      (v) => v.voice.identity === reply.identity,
    );
    expect(specView.voice).toMatchObject({ canPublish: false, hearers: [] });
    expect(specView.voice.hearing).toEqual([a.me.id, b.me.id, st.me.id].sort());
    // back to the square for the next tests
    for (const c of [a, b, spec, st])
      await c.must({ type: "leaveConversation" });
    await a.viewWhere((v) => Object.keys(v.roomOccupants).length === 0);
  });

  it("removes a member from the room when their role changes, and their new identity gets a new token", async () => {
    const { st, spec } = game;
    const old = (await voiceToken(spec)).identity;
    rooms.removeParticipant.mockClear();
    await st.must({ type: "requestPromotion", member: spec.me.id });
    const req = await spec.viewWhere((v) => v.requests.length > 0);
    await spec.must({
      type: "respondToPromotion",
      request: req.requests[0].id,
      accept: true,
    });
    await vi.waitFor(() =>
      expect(rooms.removeParticipant).toHaveBeenCalledWith("voice", old),
    );
    const now = await spec.viewWhere((v) => v.me.kind === "storyteller");
    expect(now.voice).toMatchObject({
      identity: spec.me.id,
      canPublish: true,
    });
    const reply = await voiceToken(spec);
    expect(reply.identity).toBe(spec.me.id);
    expect((await claims(reply.token)).video.canPublish).toBe(true);
  });

  it("doesn't touch the room for ordinary moves", async () => {
    const { a } = game;
    rooms.removeParticipant.mockClear();
    await a.must({ type: "raiseHand", seat: game.seats[0], raised: true });
    await game.st.must({ type: "setPhase", time: "night" });
    await drain();
    expect(rooms.removeParticipant).not.toHaveBeenCalled();
  });
});
