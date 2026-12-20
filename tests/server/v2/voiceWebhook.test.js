// @vitest-environment node
// LiveKit's participant_joined webhook (POST /livekit/webhook, #38): only
// requests signed with our API key and secret are accepted, and a
// participant who may not be in the voice room is removed at once. The
// periodic sweep is the backstop. LiveKit is a fake RoomService; the
// webhook signatures are real.
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { drain, seatedGame, startV2Server } from "./helpers";

const require = createRequire(import.meta.url);
const { createVoice } = require("../../../server/voice/index.js");
const { AccessToken } = require("livekit-server-sdk");
const { PEEK_IDENTITY } = require("../../../engine/index.ts");

const KEY = "devkey";
const SECRET = "a-secret-that-is-long-enough-for-hs256";
const URL = "ws://livekit.test:7880";

let srv;
let game;
let rooms;
let base;

beforeAll(async () => {
  rooms = {
    removeParticipant: vi.fn(async () => {}),
    listRooms: vi.fn(async () => [{ name: "hook" }]),
    listParticipants: vi.fn(async () => [
      { identity: "intruder" },
      { identity: "kept-token" },
    ]),
  };
  srv = await startV2Server({
    voice: { url: URL, apiKey: KEY, apiSecret: SECRET },
    voiceClient: createVoice({
      url: URL,
      apiKey: KEY,
      apiSecret: SECRET,
      roomService: rooms,
    }),
    voiceSweepMs: 200,
    voiceStartupGrace: 0,
  });
  base = `http://127.0.0.1:${srv.port}/livekit/webhook`;
  game = await seatedGame(srv, "hook");
});
afterAll(() => srv.stop());

/** A webhook body for `identity` joining `room`, signed with `secret`. */
async function webhook(
  room,
  identity,
  { secret = SECRET, sign = true, padding } = {},
) {
  const body = JSON.stringify({
    event: "participant_joined",
    room: { name: room },
    participant: { identity },
    id: "EV_1",
    createdAt: String(Math.floor(Date.now() / 1000)),
    ...(padding && { padding }),
  });
  const headers = { "Content-Type": "application/webhook+json" };
  if (sign) {
    const token = new AccessToken(KEY, secret);
    token.sha256 = createHash("sha256").update(body).digest("base64");
    headers.Authorization = await token.toJwt();
  }
  return fetch(base, { method: "POST", body, headers });
}

describe("the voice webhook", () => {
  it("removes a participant the game doesn't know", async () => {
    rooms.removeParticipant.mockClear();
    const res = await webhook("hook", "mallory");
    expect(res.status).toBe(200);
    await vi.waitFor(() =>
      expect(rooms.removeParticipant).toHaveBeenCalledWith("hook", "mallory"),
    );
  });

  it("ignores rooms whose session isn't loaded here", async () => {
    rooms.removeParticipant.mockClear();
    const res = await webhook("othertask", "someone");
    expect(res.status).toBe(200);
    await drain();
    expect(rooms.removeParticipant).not.toHaveBeenCalledWith(
      "othertask",
      "someone",
    );
  });

  it("leaves a member with a socket alone", async () => {
    rooms.removeParticipant.mockClear();
    const res = await webhook("hook", game.a.me.id);
    expect(res.status).toBe(200);
    await drain();
    expect(rooms.removeParticipant).not.toHaveBeenCalledWith(
      "hook",
      game.a.me.id,
    );
  });

  it("refuses unsigned or wrongly signed webhooks and acts on neither", async () => {
    rooms.removeParticipant.mockClear();
    expect((await webhook("hook", "eve", { sign: false })).status).toBe(401);
    expect(
      (await webhook("hook", "eve", { secret: "not-our-secret-not-ours!!" }))
        .status,
    ).toBe(401);
    expect(rooms.removeParticipant).not.toHaveBeenCalledWith("hook", "eve");
  });

  it("lets the Wraith's hidden identity in only while a Wraith listens in (#395)", async () => {
    const { st, a, seats } = game;
    rooms.removeParticipant.mockClear();
    await webhook("hook", PEEK_IDENTITY);
    await vi.waitFor(() =>
      expect(rooms.removeParticipant).toHaveBeenCalledWith(
        "hook",
        PEEK_IDENTITY,
      ),
    );
    await st.must({ type: "assignRole", seat: seats[0], roleId: "wraith" });
    await st.must({ type: "setWraithStyle", style: "voice" });
    await st.must({ type: "setPhase", time: "night" });
    await a.must({ type: "setWraithMode", mode: "peek" });
    await drain();
    rooms.removeParticipant.mockClear();
    await webhook("hook", PEEK_IDENTITY);
    await drain();
    expect(rooms.removeParticipant).not.toHaveBeenCalledWith(
      "hook",
      PEEK_IDENTITY,
    );
    await a.must({ type: "setWraithMode", mode: "closed" });
    await st.must({ type: "setPhase", time: "day" });
    await drain();
  });

  it("only takes POST", async () => {
    const res = await fetch(base);
    expect(res.status).toBe(405);
    expect(res.headers.get("allow")).toBe("POST");
  });

  it("refuses a body over 64 KB with 413, unread", async () => {
    // a correctly signed webhook that would remove "oscar" if it were read.
    // Only "oscar" is checked: the periodic sweep (every 200 ms) removes
    // "intruder" and "kept-token" whenever it runs, which may be during this
    // request.
    const res = await webhook("hook", "oscar", {
      padding: "x".repeat(64 * 1024),
    });
    expect(res.status).toBe(413);
    expect(res.headers.get("connection")).toBe("close");
    await drain();
    expect(rooms.removeParticipant).not.toHaveBeenCalledWith("hook", "oscar");
  });

  it("the periodic sweep removes whoever may not be in the room", async () => {
    await vi.waitFor(
      () => {
        expect(rooms.removeParticipant).toHaveBeenCalledWith(
          "hook",
          "intruder",
        );
        expect(rooms.removeParticipant).toHaveBeenCalledWith(
          "hook",
          "kept-token",
        );
      },
      { timeout: 3000 },
    );
  });
});

describe("without voice", () => {
  it("there is no webhook endpoint", async () => {
    const plain = await startV2Server();
    const res = await fetch(`http://127.0.0.1:${plain.port}/livekit/webhook`, {
      method: "POST",
      body: "{}",
    });
    expect(res.status).toBe(404);
    await plain.stop();
  });
});
