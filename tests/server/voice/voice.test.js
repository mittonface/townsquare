// @vitest-environment node
// Voice tokens (server/voice, #38): configuration, grants per role, and
// removing someone from the room, against a fake RoomService. What LiveKit
// itself does with these grants was checked by the spike
// (spikes/livekit/RESULTS.md); tests/server/v2/voice.test.js covers the
// protocol.
import { describe, it, expect, vi } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  TOKEN_TTL_SECONDS,
  createVoice,
  grantFor,
  voiceConfig,
} = require("../../../server/voice/index.js");
const { loadConfig } = require("../../../server/config.js");
const { TokenVerifier, TrackSource } = require("livekit-server-sdk");

const KEY = "devkey";
const SECRET = "a-secret-that-is-long-enough-for-hs256";

const fakeRooms = () => ({ removeParticipant: vi.fn(async () => {}) });

const setup = (roomService = fakeRooms()) => ({
  roomService,
  voice: createVoice({
    url: "ws://livekit.test:7880",
    apiKey: KEY,
    apiSecret: SECRET,
    roomService,
  }),
});

const decode = (jwt) => new TokenVerifier(KEY, SECRET).verify(jwt);

describe("voiceConfig", () => {
  it("is off when nothing is set", () => {
    expect(voiceConfig({})).toBeNull();
    expect(loadConfig({ NODE_ENV: "development" }).voice).toBeUndefined();
  });

  it("reads all three variables", () => {
    const env = {
      LIVEKIT_URL: "wss://voice.example.com",
      LIVEKIT_API_KEY: "k",
      LIVEKIT_API_SECRET: "s",
    };
    expect(voiceConfig(env)).toEqual({
      url: "wss://voice.example.com",
      apiKey: "k",
      apiSecret: "s",
    });
    expect(loadConfig({ NODE_ENV: "development", ...env }).voice).toEqual(
      voiceConfig(env),
    );
  });

  it("refuses some but not all of them, or a non-WebSocket URL", () => {
    expect(() => voiceConfig({ LIVEKIT_URL: "ws://x" })).toThrow(
      /must be set together/,
    );
    expect(() =>
      voiceConfig({ LIVEKIT_API_KEY: "k", LIVEKIT_API_SECRET: "s" }),
    ).toThrow(/must be set together/);
    expect(() =>
      voiceConfig({
        LIVEKIT_URL: "https://x",
        LIVEKIT_API_KEY: "k",
        LIVEKIT_API_SECRET: "s",
      }),
    ).toThrow(/ws:\/\/ or wss:\/\//);
  });
});

describe("grants", () => {
  it("lets speakers publish their microphone only, and subscribe", () => {
    expect(grantFor({ room: "abc", canPublish: true })).toEqual({
      room: "abc",
      roomJoin: true,
      canSubscribe: true,
      canPublish: true,
      canPublishSources: [TrackSource.MICROPHONE],
      canPublishData: false,
      canUpdateOwnMetadata: false,
    });
  });

  it("makes listeners hidden and unable to publish", () => {
    expect(grantFor({ room: "abc", canPublish: false })).toEqual({
      room: "abc",
      roomJoin: true,
      canSubscribe: true,
      canPublish: false,
      hidden: true,
      canPublishData: false,
      canUpdateOwnMetadata: false,
    });
  });
});

describe("mintToken", () => {
  it("names the identity and room, with a short lifetime and no display name", async () => {
    const { voice } = setup();
    const jwt = await voice.mintToken({
      room: "abc",
      identity: "account-1",
      canPublish: true,
    });
    const claims = await decode(jwt);
    expect(claims.sub).toBe("account-1");
    expect(claims.name ?? "").toBe("");
    expect(claims.video.room).toBe("abc");
    expect(claims.video.canPublish).toBe(true);
    expect(claims.video.hidden ?? false).toBe(false);
    expect(claims.exp - claims.nbf).toBeLessThanOrEqual(TOKEN_TTL_SECONDS);
    expect(TOKEN_TTL_SECONDS).toBeLessThanOrEqual(15 * 60);
  });

  it("mints a hidden, listen-only token for a spectator's listener id", async () => {
    const { voice } = setup();
    const claims = await decode(
      await voice.mintToken({
        room: "abc",
        identity: "listener:4",
        canPublish: false,
      }),
    );
    expect(claims.sub).toBe("listener:4");
    expect(claims.video).toMatchObject({
      room: "abc",
      canPublish: false,
      canSubscribe: true,
      hidden: true,
    });
  });

  it("can't be verified with another secret", async () => {
    const { voice } = setup();
    const jwt = await voice.mintToken({
      room: "abc",
      identity: "x",
      canPublish: true,
    });
    await expect(
      new TokenVerifier(KEY, "another-secret-another-secret!!").verify(jwt),
    ).rejects.toThrow();
  });
});

describe("removeParticipant", () => {
  it("asks LiveKit to remove the identity from the room", async () => {
    const { voice, roomService } = setup();
    expect(await voice.removeParticipant("abc", "p1")).toBe(true);
    expect(roomService.removeParticipant).toHaveBeenCalledWith("abc", "p1");
  });

  it("treats someone who isn't connected as already removed", async () => {
    const rooms = {
      removeParticipant: vi.fn(async () => {
        throw Object.assign(new Error("participant not found"), {
          status: 404,
          code: "not_found",
        });
      }),
    };
    const { voice } = setup(rooms);
    expect(await voice.removeParticipant("abc", "p1")).toBe(false);
  });

  it("passes on other failures", async () => {
    const rooms = {
      removeParticipant: vi.fn(async () => {
        throw Object.assign(new Error("unavailable"), { status: 503 });
      }),
    };
    const { voice } = setup(rooms);
    await expect(voice.removeParticipant("abc", "p1")).rejects.toThrow(
      "unavailable",
    );
  });
});

describe("deleteRoom (#145)", () => {
  it("asks LiveKit to delete the room", async () => {
    const rooms = { deleteRoom: vi.fn(async () => {}) };
    const { voice } = setup(rooms);
    expect(await voice.deleteRoom("abc")).toBe(true);
    expect(rooms.deleteRoom).toHaveBeenCalledWith("abc");
  });

  it("treats a room that doesn't exist as deleted, and passes on other failures", async () => {
    const failing = (error) =>
      setup({ deleteRoom: vi.fn(async () => Promise.reject(error)) }).voice;
    const missing = Object.assign(new Error("room not found"), {
      status: 404,
      code: "not_found",
    });
    expect(await failing(missing).deleteRoom("abc")).toBe(false);
    const down = Object.assign(new Error("unavailable"), { status: 503 });
    await expect(failing(down).deleteRoom("abc")).rejects.toThrow(
      "unavailable",
    );
  });
});

describe("cameras (#129)", () => {
  it("a speaker allowed a camera may publish the microphone and the camera", () => {
    expect(
      grantFor({ room: "abc", canPublish: true, canPublishVideo: true })
        .canPublishSources,
    ).toEqual([TrackSource.MICROPHONE, TrackSource.CAMERA]);
    // a listener's grant never has one
    expect(
      grantFor({ room: "abc", canPublish: false, canPublishVideo: true }),
    ).toMatchObject({ canPublish: false, hidden: true });
  });

  it("mints the camera into the token only when allowed", async () => {
    const { voice } = setup();
    const sources = async (canPublishVideo) =>
      (
        await decode(
          await voice.mintToken({
            room: "abc",
            identity: "p1",
            canPublish: true,
            canPublishVideo,
          }),
        )
      ).video.canPublishSources;
    expect(await sources(true)).toEqual(["microphone", "camera"]);
    expect(await sources(false)).toEqual(["microphone"]);
  });

  it("grants and takes away the camera with the whole permission, mic kept", async () => {
    const rooms = { updateParticipant: vi.fn(async () => ({})) };
    const { voice } = setup(rooms);
    expect(await voice.setCameraAllowed("abc", "p1", false)).toBe(true);
    expect(rooms.updateParticipant).toHaveBeenLastCalledWith("abc", "p1", {
      permission: {
        canSubscribe: true,
        canPublish: true,
        canPublishData: false,
        canUpdateMetadata: false,
        hidden: false,
        canPublishSources: [TrackSource.MICROPHONE],
      },
    });
    await voice.setCameraAllowed("abc", "p1", true);
    expect(
      rooms.updateParticipant.mock.lastCall[2].permission.canPublishSources,
    ).toEqual([TrackSource.MICROPHONE, TrackSource.CAMERA]);
  });

  it("treats someone not in the room as nothing to do, and passes on other failures", async () => {
    const fail = (error) => ({
      updateParticipant: vi.fn(async () => {
        throw error;
      }),
    });
    const notFound = Object.assign(new Error("no"), { status: 404 });
    expect(
      await setup(fail(notFound)).voice.setCameraAllowed("abc", "p1", false),
    ).toBe(false);
    const down = Object.assign(new Error("unavailable"), { status: 503 });
    await expect(
      setup(fail(down)).voice.setCameraAllowed("abc", "p1", false),
    ).rejects.toThrow("unavailable");
  });

  it("lists whether each participant may publish a camera and does", async () => {
    const rooms = {
      listParticipants: vi.fn(async () => [
        {
          identity: "p1",
          permission: {
            canPublishSources: [TrackSource.MICROPHONE, TrackSource.CAMERA],
          },
          tracks: [{ source: TrackSource.CAMERA }],
        },
        {
          identity: "p2",
          permission: { canPublishSources: [TrackSource.MICROPHONE] },
          tracks: [{ source: TrackSource.MICROPHONE }],
        },
        { identity: "listener:x" },
      ]),
    };
    expect(await setup(rooms).voice.listParticipants("abc")).toEqual([
      { identity: "p1", cameraAllowed: true, camera: true },
      { identity: "p2", cameraAllowed: false, camera: false },
      { identity: "listener:x", cameraAllowed: false, camera: false },
    ]);
  });
});
