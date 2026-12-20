// @vitest-environment node
// The Wraith in voice (#395) over the /v2 protocol: the hidden connection's
// token (hidden, listen-only, only for a Wraith listening in), its removal
// from the LiveKit room the moment it stops listening, the server's own
// seed for the catch rolls, and night privacy frame by frame: listening in,
// the rolls and a pull-in send nobody outside the chat a single frame, and
// nobody but the storytellers the rolls. LiveKit is a fake RoomService;
// tokens are real JWTs.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createRequire } from "node:module";
import { drain, seatedGame, startV2Server } from "./helpers";

const require = createRequire(import.meta.url);
const { createVoice } = require("../../../server/voice/index.js");
const { PEEK_IDENTITY } = require("../../../engine/index.ts");
const { TokenVerifier } = require("livekit-server-sdk");

const KEY = "devkey";
const SECRET = "a-secret-that-is-long-enough-for-hs256";
const URL = "ws://livekit.test:7880";

let nextId = 1;
/** Ask for a voice token (`peek`: the Wraith's hidden one). */
async function voiceToken(client, peek = false) {
  const id = `w${nextId++}`;
  client.send(
    peek ? { t: "voiceToken", id, peek: true } : { t: "voiceToken", id },
  );
  return client.next((m) => m.t === "voiceToken" && m.id === id);
}

const claims = (token) => new TokenVerifier(KEY, SECRET).verify(token);

describe("the Wraith in voice (#395)", () => {
  let srv;
  let rooms;
  let n = 0;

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
  });
  afterAll(() => srv.stop());

  /**
   * Alice the Wraith in voice at night, Bob and Cara good players, a
   * spectator; the catch chance `chance`.
   */
  async function game(chance = 7) {
    const name = `wraith${++n}`;
    const { st, a, b, spec, seats } = await seatedGame(srv, name);
    const c = await srv.join(name, "player", { name: "Cara" });
    const seatC = (await st.must({ type: "addSeats", count: 1 })).public
      .seats[2];
    await c.must({ type: "claimSeat", seat: seatC });
    await st.must({ type: "assignRole", seat: seats[0], roleId: "wraith" });
    await st.must({ type: "setWraithStyle", style: "voice" });
    await st.must({ type: "setWraithCatchChance", chance });
    const last = await st.must({ type: "setPhase", time: "night" });
    await Promise.all([a, b, c, spec].map((x) => x.viewAt(last.version)));
    await drain();
    return { name, st, a, b, c, spec, seats };
  }

  it("gives only a Wraith listening in a hidden, listen-only token for the hidden identity", async () => {
    const { st, a, b, spec } = await game();
    // eyes closed: no
    expect(await voiceToken(a, true)).toMatchObject({
      ok: false,
      error: "not_allowed",
    });
    for (const x of [st, b, spec]) {
      expect(await voiceToken(x, true)).toMatchObject({
        ok: false,
        error: "not_allowed",
      });
    }
    const v = await a.must({ type: "setWraithMode", mode: "peek" });
    expect(v.voice.peek).toMatchObject({ identity: PEEK_IDENTITY });
    const reply = await voiceToken(a, true);
    expect(reply).toMatchObject({
      ok: true,
      url: URL,
      identity: PEEK_IDENTITY,
    });
    const c = await claims(reply.token);
    expect(c.sub).toBe(PEEK_IDENTITY);
    // hidden from everyone in the room, and can't publish anything: no
    // microphone, no camera, no data, whatever its client does
    expect(c.video).toMatchObject({
      roomJoin: true,
      canSubscribe: true,
      canPublish: false,
      canPublishData: false,
      hidden: true,
    });
    expect(c.video.canPublishSources ?? []).toEqual([]);
    // still the same, obviously
    await a.must({ type: "setWraithMode", mode: "open" });
    expect(
      (await claims((await voiceToken(a, true)).token)).video,
    ).toMatchObject({ canPublish: false, hidden: true });
    // its own token is still a player's, under its own id
    const own = await voiceToken(a);
    expect(own.identity).toBe(a.me.id);
  });

  it("removes the hidden identity from the room the moment the Wraith stops listening", async () => {
    const { name, st, a } = await game();
    await a.must({ type: "setWraithMode", mode: "peek" });
    rooms.removeParticipant.mockClear();
    await a.must({ type: "setWraithMode", mode: "open" });
    await drain();
    expect(rooms.removeParticipant).not.toHaveBeenCalled();
    await a.must({ type: "setWraithMode", mode: "closed" });
    await vi.waitFor(() =>
      expect(rooms.removeParticipant).toHaveBeenCalledWith(name, PEEK_IDENTITY),
    );
    // and at dawn
    await a.must({ type: "setWraithMode", mode: "peek" });
    rooms.removeParticipant.mockClear();
    await st.must({ type: "setPhase", time: "day" });
    await vi.waitFor(() =>
      expect(rooms.removeParticipant).toHaveBeenCalledWith(name, PEEK_IDENTITY),
    );
  });

  it("rolls from the server's seed, never the storyteller's", async () => {
    const { st, a, b } = await game(50);
    await a.must({ type: "setWraithMode", mode: "peek" });
    const rolls = new Set();
    for (let i = 0; i < 6; i++) {
      // the same seed every time: the engine would roll the same from it
      const v = await st.must({
        type: "startConversation",
        with: [b.me.id],
        seed: 12345,
      });
      rolls.add(v.wraith.checks.at(-1).roll);
      await st.must({ type: "leaveConversation" });
    }
    expect(rolls.size).toBeGreaterThan(1);
  });

  it("sends no player outside the chat a frame for listening in, a roll or a pull-in, and the woken player no roll", async () => {
    const { st, a, b, c, spec } = await game(100);
    const mark = (x) => x.raw.length;
    // listening in: nothing at all to anyone else
    const before = { b: mark(b), c: mark(c), spec: mark(spec) };
    for (const mode of ["peek", "open", "closed", "peek"]) {
      await a.must({ type: "setWraithMode", mode });
    }
    await st.viewAt(a.view.version);
    await drain();
    expect({ b: mark(b), c: mark(c), spec: mark(spec) }).toEqual(before);

    // Bob is woken: caught (100%). He hears and sees nothing of it
    const bFrom = mark(b);
    const cFrom = mark(c);
    const specFrom = mark(spec);
    let v = await st.must({ type: "startConversation", with: [b.me.id] });
    const chat = Object.values(v.conversations.byId).find((x) =>
      x.members.includes(st.me.id),
    ).id;
    expect(v.wraith.checks).toEqual([
      expect.objectContaining({ to: b.me.id, why: "roll", pullIn: true }),
    ]);
    const invite = (await b.viewAt(v.version)).conversations.invites[0];
    await b.must({ type: "respondToInvite", invite: invite.id, accept: true });
    const av = await a.viewAt(b.view.version);
    // Alice hears them, hidden
    expect(av.voice.peek.hearing.sort()).toEqual([b.me.id, st.me.id].sort());
    // Bob's allow list lets the hidden identity in, as it would without a
    // Wraith, and nothing names Alice
    expect(b.view.voice.hearers).toContain(PEEK_IDENTITY);
    expect(b.view.voice.hearers).not.toContain(a.me.id);
    await drain();
    const bobSaw = b.raw.slice(bFrom).join("");
    for (const word of ['"checks"', '"pullIn"', '"listening"', '"peek":{']) {
      expect(bobSaw).not.toContain(word);
    }

    // pulled in: Bob sees Alice; Cara gets no frame at all
    const cMark = mark(c);
    v = await st.must({
      type: "pullInWraith",
      conversation: chat,
      wraith: a.me.id,
    });
    const bv = await b.viewAt(v.version);
    expect(bv.conversations.byId[chat].members).toContain(a.me.id);
    expect(bv.voice.hearing).toContain(a.me.id);
    const pulled = await a.viewAt(v.version);
    expect(pulled.conversations.byId[chat].members).toContain(a.me.id);
    expect(pulled.voice.canPublishVideo).toBe(true);
    await drain();
    expect(mark(c)).toBe(cMark);
    // (spectators see every chat as it is, night or day: to them Alice
    // just joined it, like anyone woken)
    const seen = await spec.viewAt(v.version);
    expect(seen.conversations.byId[chat].members).toContain(a.me.id);
    expect(seen.wraith).toBeNull();
    // nor anything of the Wraith, ever
    for (const x of [c, spec]) {
      const text = x.raw.slice(x === c ? cFrom : specFrom).join("");
      expect(text).not.toContain('"checks"');
      expect(text).not.toContain(PEEK_IDENTITY);
    }

    // Bob leaves: Alice goes back to the square, hidden again
    v = await b.must({ type: "leaveConversation" });
    const back = await a.viewAt(v.version);
    expect(
      Object.values(back.conversations.byId).some((x) =>
        x.members.includes(a.me.id),
      ),
    ).toBe(false);
    expect(back.voice.peek).toMatchObject({ identity: PEEK_IDENTITY });
  });
});
