// @vitest-environment node
// Cameras over the /v2 protocol (#129): the camera grant in voice tokens,
// and the server taking the camera away in LiveKit (updateParticipant)
// whenever the game stops allowing it: nightfall outside a storyteller
// conversation, a storyteller's switch. The webhooks and the sweep are the
// backstop for a modified client that publishes one anyway. LiveKit is a
// fake RoomService; tokens and webhook signatures are real.
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { delay, seatedGame, startV2Server } from "./helpers";

const require = createRequire(import.meta.url);
const { createVoice } = require("../../../server/voice/index.js");
const {
  AccessToken,
  TokenVerifier,
  TrackSource,
} = require("livekit-server-sdk");

const KEY = "devkey";
const SECRET = "a-secret-that-is-long-enough-for-hs256";
const URL = "ws://livekit.test:7880";

let nextId = 1;
async function voiceToken(client) {
  const id = `c${nextId++}`;
  client.send({ t: "voiceToken", id });
  return client.next((m) => m.t === "voiceToken" && m.id === id);
}

const sourcesIn = async (reply) =>
  (await new TokenVerifier(KEY, SECRET).verify(reply.token)).video
    .canPublishSources;

let srv;
let rooms;
let participants;
let base;

/** A participant as LiveKit lists it. */
const lk = (room, identity, { granted, publishing }) => ({
  room,
  identity,
  permission: {
    canPublishSources: granted
      ? [TrackSource.MICROPHONE, TrackSource.CAMERA]
      : [TrackSource.MICROPHONE],
  },
  tracks: publishing ? [{ source: TrackSource.CAMERA }] : [],
});

/** The camera grants the server sent, as [identity, allowed]. */
const grants = () =>
  rooms.updateParticipant.mock.calls.map(([, identity, { permission }]) => [
    identity,
    permission.canPublishSources.includes(TrackSource.CAMERA),
  ]);

beforeAll(async () => {
  participants = [];
  rooms = {
    removeParticipant: vi.fn(async () => {}),
    updateParticipant: vi.fn(async () => ({})),
    listRooms: vi.fn(async () =>
      [...new Set(participants.map((p) => p.room))].map((name) => ({ name })),
    ),
    listParticipants: vi.fn(async (room) =>
      participants.filter((p) => p.room === room),
    ),
  };
  srv = await startV2Server({
    voice: { url: URL, apiKey: KEY, apiSecret: SECRET },
    voiceClient: createVoice({
      url: URL,
      apiKey: KEY,
      apiSecret: SECRET,
      roomService: rooms,
    }),
    voiceSweepMs: 100,
    voiceStartupGrace: 0,
  });
  base = `http://127.0.0.1:${srv.port}/livekit/webhook`;
});
afterAll(() => srv.stop());
beforeEach(() => {
  participants = [];
  rooms.updateParticipant.mockClear();
});

/** A signed LiveKit webhook. */
async function webhook(event) {
  const body = JSON.stringify({
    id: "EV_1",
    createdAt: String(Math.floor(Date.now() / 1000)),
    ...event,
  });
  const token = new AccessToken(KEY, SECRET);
  token.sha256 = createHash("sha256").update(body).digest("base64");
  return fetch(base, {
    method: "POST",
    body,
    headers: {
      "Content-Type": "application/webhook+json",
      Authorization: await token.toJwt(),
    },
  });
}

describe("camera grants", () => {
  it("by day, a speaker's token may publish the camera; a spectator's nothing", async () => {
    const game = await seatedGame(srv, "camday");
    expect(await sourcesIn(await voiceToken(game.a))).toEqual([
      "microphone",
      "camera",
    ]);
    expect(await sourcesIn(await voiceToken(game.st))).toEqual([
      "microphone",
      "camera",
    ]);
    const spec = await voiceToken(game.spec);
    expect(
      (await new TokenVerifier(KEY, SECRET).verify(spec.token)).video,
    ).toMatchObject({ canPublish: false, hidden: true });
    expect(game.a.view.voice).toMatchObject({
      canPublishVideo: true,
      seeing: [game.b.me.id, game.st.me.id].sort(),
    });
  });

  it("nightfall takes the camera from everyone outside a storyteller conversation, and daybreak gives it back", async () => {
    const { st, a, b } = await seatedGame(srv, "camnight");
    // st and a talk; b stays in the town square
    const started = await st.must({
      type: "startConversation",
      with: [a.me.id],
    });
    const conversation = Object.keys(started.conversations.byId)[0];
    const invited = await a.viewWhere((v) => v.conversations.invites.length);
    await a.must({
      type: "respondToInvite",
      invite: invited.conversations.invites[0].id,
      accept: true,
    });
    rooms.updateParticipant.mockClear();
    await st.must({ type: "setPhase", time: "night" });
    await vi.waitFor(() => expect(grants()).toEqual([[b.me.id, false]]));
    // a token minted now has no camera for b, and one for a
    expect(await sourcesIn(await voiceToken(b))).toEqual(["microphone"]);
    expect(await sourcesIn(await voiceToken(a))).toEqual([
      "microphone",
      "camera",
    ]);
    const night = await a.viewWhere((v) => v.public.phase.time === "night");
    expect(night.voice.seeing).toEqual([st.me.id]);
    expect(night.conversations.byId[conversation]).toBeTruthy();
    // a leaves: a's camera goes; st stays in the conversation (#188), and
    // keeps theirs until they leave too
    rooms.updateParticipant.mockClear();
    await a.must({ type: "leaveConversation" });
    await vi.waitFor(() => expect(grants()).toEqual([[a.me.id, false]]));
    rooms.updateParticipant.mockClear();
    await st.must({ type: "leaveConversation" });
    await vi.waitFor(() => expect(grants()).toEqual([[st.me.id, false]]));
    rooms.updateParticipant.mockClear();
    await st.must({ type: "setPhase", time: "day" });
    await vi.waitFor(() =>
      expect(grants().sort()).toEqual(
        [
          [a.me.id, true],
          [b.me.id, true],
          [st.me.id, true],
        ].sort(),
      ),
    );
  });

  it("the storytellers' switches take cameras away for everyone or for one player", async () => {
    const { st, a, b } = await seatedGame(srv, "camswitch");
    await st.must({ type: "setCameraBlocked", member: a.me.id, blocked: true });
    await vi.waitFor(() => expect(grants()).toEqual([[a.me.id, false]]));
    expect(await sourcesIn(await voiceToken(a))).toEqual(["microphone"]);
    const view = await b.viewWhere((v) => v.public.cameras.blocked.length);
    expect(view.voice.seeing).toEqual([st.me.id]);
    rooms.updateParticipant.mockClear();
    await st.must({ type: "setCamerasOff", off: true });
    await vi.waitFor(() =>
      expect(grants().sort()).toEqual(
        [
          [b.me.id, false],
          [st.me.id, false],
        ].sort(),
      ),
    );
  });

  it("doesn't touch grants for ordinary changes", async () => {
    const { st, a, seats } = await seatedGame(srv, "camquiet");
    await a.must({ type: "raiseHand", seat: seats[0], raised: true });
    await st.must({ type: "enterRoom", room: "tower" });
    await delay(30);
    expect(rooms.updateParticipant).not.toHaveBeenCalled();
  });
});

describe("the camera backstop", () => {
  it("a camera published at night outside a storyteller conversation loses the grant at once", async () => {
    const { st, a } = await seatedGame(srv, "camhook");
    await st.must({ type: "setPhase", time: "night" });
    await vi.waitFor(() => expect(grants().length).toBeGreaterThan(0));
    rooms.updateParticipant.mockClear();
    const res = await webhook({
      event: "track_published",
      room: { name: "camhook" },
      participant: { identity: a.me.id },
      track: { sid: "TR_1", type: "VIDEO", source: "CAMERA" },
    });
    expect(res.status).toBe(200);
    await vi.waitFor(() => expect(grants()).toEqual([[a.me.id, false]]));
    // a microphone is fine
    rooms.updateParticipant.mockClear();
    await webhook({
      event: "track_published",
      room: { name: "camhook" },
      participant: { identity: a.me.id },
      track: { sid: "TR_2", type: "AUDIO", source: "MICROPHONE" },
    });
    await delay(50);
    expect(rooms.updateParticipant).not.toHaveBeenCalled();
  });

  it("someone joining at night with a day token's camera grant loses it", async () => {
    const { st, a } = await seatedGame(srv, "camjoin");
    await st.must({ type: "setPhase", time: "night" });
    await vi.waitFor(() => expect(grants().length).toBeGreaterThan(0));
    rooms.updateParticipant.mockClear();
    await webhook({
      event: "participant_joined",
      room: { name: "camjoin" },
      participant: {
        identity: a.me.id,
        permission: {
          canPublish: true,
          canPublishSources: ["MICROPHONE", "CAMERA"],
        },
      },
    });
    await vi.waitFor(() => expect(grants()).toEqual([[a.me.id, false]]));
  });

  it("the sweep takes the camera from anyone who may not have it, and gives it back to who may", async () => {
    const { st, a, b } = await seatedGame(srv, "camsweep");
    await st.must({ type: "setPhase", time: "night" });
    await vi.waitFor(() => expect(grants().length).toBeGreaterThan(0));
    await st.must({ type: "setPhase", time: "day" });
    await delay(20);
    await st.must({ type: "setPhase", time: "night" });
    await delay(20);
    rooms.updateParticipant.mockClear();
    participants = [
      // kept a camera (a grant change that failed, say)
      lk("camsweep", a.me.id, { granted: false, publishing: true }),
      lk("camsweep", b.me.id, { granted: false, publishing: false }),
    ];
    await vi.waitFor(() => expect(grants()).toContainEqual([a.me.id, false]), {
      timeout: 2000,
    });
    expect(grants()).not.toContainEqual([b.me.id, false]);
    // by day, a missing grant is restored
    await st.must({ type: "setPhase", time: "day" });
    rooms.updateParticipant.mockClear();
    participants = [
      lk("camsweep", b.me.id, { granted: false, publishing: false }),
    ];
    await vi.waitFor(() => expect(grants()).toContainEqual([b.me.id, true]), {
      timeout: 2000,
    });
  });
});
