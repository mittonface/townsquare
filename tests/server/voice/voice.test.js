// @vitest-environment node
// The voice control plane (server/voice, #38): allow lists, tokens and the
// subscription diff, against a mocked RoomService. The real LiveKit behaviour is checked by the spike in
// spikes/livekit/, which doesn't run in CI.
import { describe, it, expect, vi } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  allowLists,
  createVoice,
  diffSubscriptions,
  grantFor,
  hearingFromConversations,
} = require("../../../server/voice/index.js");
const { TokenVerifier, TrackType } = require("livekit-server-sdk");

const AUDIO = TrackType.AUDIO;
const VIDEO = TrackType.VIDEO;

/** A participant with one audio track `TR_<identity>` and sid `PA_<identity>`. */
const person = (identity, extraTracks = []) => ({
  identity,
  sid: `PA_${identity}`,
  tracks: [{ sid: `TR_${identity}`, type: AUDIO }, ...extraTracks],
});
const listener = (identity) => ({
  identity,
  sid: `PA_${identity}`,
  tracks: [],
});

/** A RoomService whose room holds `participants` (mutable). */
function mockRoomService(participants) {
  return {
    participants,
    listParticipants: vi.fn(async () => participants),
    updateSubscriptions: vi.fn(async () => {}),
  };
}

const setup = (participants) => {
  const roomService = mockRoomService(participants);
  const voice = createVoice({
    url: "http://livekit.test",
    apiKey: "key",
    apiSecret: "a-secret-that-is-long-enough-for-hs256",
    roomService,
  });
  return { voice, roomService };
};

const calls = (roomService) =>
  roomService.updateSubscriptions.mock.calls.map(
    ([, identity, trackSids, subscribe]) => ({
      identity,
      trackSids,
      subscribe,
    }),
  );

describe("hearingFromConversations", () => {
  it("everyone hears everyone else in their conversation", () => {
    const hearing = hearingFromConversations({
      square: ["a", "b", "c"],
      whisper: ["d", "e"],
    });
    expect([...hearing.get("a")]).toEqual(["b", "c"]);
    expect([...hearing.get("d")]).toEqual(["e"]);
  });

  it("someone alone hears nobody", () => {
    expect([...hearingFromConversations({ x: ["a"] }).get("a")]).toEqual([]);
  });
});

describe("allowLists", () => {
  it("lists, for each speaker, who may hear them", () => {
    const lists = allowLists(
      hearingFromConversations({
        square: ["a", "b", "c"],
        whisper: ["d", "e"],
      }),
    );
    expect(Object.fromEntries(lists)).toEqual({
      a: ["b", "c"],
      b: ["a", "c"],
      c: ["a", "b"],
      d: ["e"],
      e: ["d"],
    });
  });

  it("gives someone nobody may hear an empty list", () => {
    expect(allowLists({ a: [], b: ["c"] }).get("a")).toEqual([]);
  });

  it("includes listeners who publish nothing (spectators)", () => {
    const lists = allowLists({ a: ["b"], b: ["a"], spec: ["a", "b"] });
    expect(lists.get("a")).toEqual(["b", "spec"]);
    expect(lists.get("spec")).toEqual([]);
  });

  it("never lists a speaker as their own listener", () => {
    expect(allowLists({ a: ["a"] }).get("a")).toEqual([]);
  });
});

describe("diffSubscriptions", () => {
  const room = ["a", "b", "c"].map((id) => person(id));

  it("subscribes each listener to the speakers' audio tracks", () => {
    const { calls, next } = diffSubscriptions(
      room,
      { a: ["b", "c"], b: ["a"] },
      new Map(),
    );
    expect(calls).toEqual([
      {
        identity: "a",
        sid: "PA_a",
        trackSids: ["TR_b", "TR_c"],
        subscribe: true,
      },
      { identity: "b", sid: "PA_b", trackSids: ["TR_a"], subscribe: true },
    ]);
    expect(next.get("PA_a")).toEqual(new Set(["TR_b", "TR_c"]));
    expect(next.has("PA_c")).toBe(false);
  });

  it("makes no calls when nothing changed", () => {
    const applied = new Map([["PA_a", new Set(["TR_b"])]]);
    expect(diffSubscriptions(room, { a: ["b"] }, applied).calls).toEqual([]);
  });

  it("unsubscribes tracks the listener should no longer hear", () => {
    const applied = new Map([["PA_a", new Set(["TR_b", "TR_c"])]]);
    expect(diffSubscriptions(room, { a: ["c"] }, applied).calls).toEqual([
      { identity: "a", sid: "PA_a", trackSids: ["TR_b"], subscribe: false },
    ]);
  });

  it("unsubscribes everything from a listener missing from the map", () => {
    const applied = new Map([["PA_a", new Set(["TR_b"])]]);
    const { calls, next } = diffSubscriptions(room, {}, applied);
    expect(calls).toEqual([
      { identity: "a", sid: "PA_a", trackSids: ["TR_b"], subscribe: false },
    ]);
    expect(next.size).toBe(0);
  });

  it("never subscribes a listener to themself", () => {
    expect(diffSubscriptions(room, { a: ["a"] }, new Map()).calls).toEqual([]);
  });

  it("ignores video tracks", () => {
    const withVideo = [
      person("a"),
      person("b", [{ sid: "TR_bv", type: VIDEO }]),
    ];
    expect(diffSubscriptions(withVideo, { a: ["b"] }, new Map()).calls).toEqual(
      [{ identity: "a", sid: "PA_a", trackSids: ["TR_b"], subscribe: true }],
    );
  });

  it("skips listeners and speakers who aren't in the room", () => {
    expect(
      diffSubscriptions(room, { a: ["zed"], ghost: ["a"] }, new Map()).calls,
    ).toEqual([]);
  });

  it("accepts a Map of Sets as the desired state", () => {
    const desired = new Map([["a", new Set(["b"])]]);
    expect(diffSubscriptions(room, desired, new Map()).calls).toHaveLength(1);
  });

  it("forgets tracks that were unpublished without a call", () => {
    const applied = new Map([["PA_a", new Set(["TR_b", "TR_gone"])]]);
    const { calls, next } = diffSubscriptions(room, { a: ["b"] }, applied);
    expect(calls).toEqual([]);
    expect(next.get("PA_a")).toEqual(new Set(["TR_b"]));
  });

  it("treats a reconnected listener (new sid) as subscribed to nothing", () => {
    const applied = new Map([["PA_a", new Set(["TR_b"])]]);
    const reconnected = [{ ...person("a"), sid: "PA_a2" }, person("b")];
    expect(diffSubscriptions(reconnected, { a: ["b"] }, applied).calls).toEqual(
      [{ identity: "a", sid: "PA_a2", trackSids: ["TR_b"], subscribe: true }],
    );
  });

  it("follows a speaker's republished track (new track sid)", () => {
    const applied = new Map([["PA_a", new Set(["TR_b"])]]);
    const republished = [
      person("a"),
      { identity: "b", sid: "PA_b", tracks: [{ sid: "TR_b2", type: AUDIO }] },
    ];
    expect(diffSubscriptions(republished, { a: ["b"] }, applied).calls).toEqual(
      [{ identity: "a", sid: "PA_a", trackSids: ["TR_b2"], subscribe: true }],
    );
  });
});

describe("applySubscriptions", () => {
  const square = () => ({ square: ["a", "b", "c"], whisper: ["d", "e"] });

  it("applies the initial state, then only the difference of a move", async () => {
    const { voice, roomService } = setup(
      ["a", "b", "c", "d", "e"].map((id) => person(id)),
    );
    await voice.applySubscriptions("r", hearingFromConversations(square()));
    expect(roomService.updateSubscriptions).toHaveBeenCalledTimes(5);

    roomService.updateSubscriptions.mockClear();
    // c moves from the square to the whisper
    const made = await voice.applySubscriptions(
      "r",
      hearingFromConversations({
        square: ["a", "b"],
        whisper: ["c", "d", "e"],
      }),
    );
    const expected = [
      { identity: "a", trackSids: ["TR_c"], subscribe: false },
      { identity: "b", trackSids: ["TR_c"], subscribe: false },
      { identity: "c", trackSids: ["TR_d", "TR_e"], subscribe: true },
      { identity: "c", trackSids: ["TR_a", "TR_b"], subscribe: false },
      { identity: "d", trackSids: ["TR_c"], subscribe: true },
      { identity: "e", trackSids: ["TR_c"], subscribe: true },
    ];
    expect(made).toEqual(expected);
    expect(calls(roomService)).toEqual(expected);
    expect(roomService.updateSubscriptions.mock.calls[0][0]).toBe("r");
  });

  it("is a no-op when applied twice", async () => {
    const { voice, roomService } = setup(
      ["a", "b", "c", "d", "e"].map((id) => person(id)),
    );
    await voice.applySubscriptions("r", hearingFromConversations(square()));
    roomService.updateSubscriptions.mockClear();
    expect(
      await voice.applySubscriptions("r", hearingFromConversations(square())),
    ).toEqual([]);
    expect(roomService.updateSubscriptions).not.toHaveBeenCalled();
  });

  it("subscribes a hidden spectator (a listener with no tracks)", async () => {
    const { voice, roomService } = setup([
      person("a"),
      person("b"),
      listener("spec"),
    ]);
    await voice.applySubscriptions("r", { spec: ["a", "b"] });
    expect(calls(roomService)).toEqual([
      { identity: "spec", trackSids: ["TR_a", "TR_b"], subscribe: true },
    ]);
  });

  it("keeps rooms apart", async () => {
    const { voice, roomService } = setup([person("a"), person("b")]);
    await voice.applySubscriptions("r1", { a: ["b"] });
    await voice.applySubscriptions("r2", { a: ["b"] });
    expect(roomService.updateSubscriptions).toHaveBeenCalledTimes(2);
  });

  it("forgetRoom drops the applied state", async () => {
    const { voice, roomService } = setup([person("a"), person("b")]);
    await voice.applySubscriptions("r", { a: ["b"] });
    voice.forgetRoom("r");
    await voice.applySubscriptions("r", { a: ["b"] });
    expect(roomService.updateSubscriptions).toHaveBeenCalledTimes(2);
  });

  it("retries a failed call on the next apply, and only that one", async () => {
    const { voice, roomService } = setup([
      person("a"),
      person("b"),
      person("c"),
    ]);
    roomService.updateSubscriptions.mockImplementation(
      async (_room, identity) => {
        if (identity === "b") throw new Error("twirp error");
      },
    );
    await expect(
      voice.applySubscriptions("r", { a: ["c"], b: ["c"] }),
    ).rejects.toThrow("twirp error");

    roomService.updateSubscriptions.mockReset();
    roomService.updateSubscriptions.mockResolvedValue(undefined);
    await voice.applySubscriptions("r", { a: ["c"], b: ["c"] });
    expect(calls(roomService)).toEqual([
      { identity: "b", trackSids: ["TR_c"], subscribe: true },
    ]);
  });
});

describe("mintToken", () => {
  const { voice } = setup([]);
  const verify = (jwt) =>
    new TokenVerifier("key", "a-secret-that-is-long-enough-for-hs256").verify(
      jwt,
    );

  it("players can publish their microphone and subscribe", async () => {
    const jwt = await voice.mintToken({
      room: "s1",
      identity: "acc1",
      name: "Ann",
      kind: "player",
    });
    const claims = await verify(jwt);
    expect(claims.sub).toBe("acc1");
    expect(claims.name).toBe("Ann");
    expect(claims.video).toMatchObject({
      room: "s1",
      roomJoin: true,
      canPublish: true,
      canSubscribe: true,
      canPublishData: false,
      canPublishSources: ["microphone"],
    });
    expect(claims.video.hidden).toBeFalsy();
  });

  it("storytellers get the same grant as players", () => {
    expect(grantFor("storyteller", "s1")).toEqual(grantFor("player", "s1"));
  });

  it("spectators are hidden and can't publish", async () => {
    const jwt = await voice.mintToken({
      room: "s1",
      identity: "acc2",
      kind: "spectator",
    });
    expect((await verify(jwt)).video).toMatchObject({
      room: "s1",
      roomJoin: true,
      canPublish: false,
      canSubscribe: true,
      hidden: true,
    });
  });

  it("rejects an unknown kind", async () => {
    await expect(
      voice.mintToken({ room: "s1", identity: "x", kind: "admin" }),
    ).rejects.toThrow("unknown voice kind");
  });
});
