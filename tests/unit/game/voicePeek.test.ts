// The Wraith's hidden connection (#395, src/game/voice/index.ts): while the
// view says the Wraith listens in (`voice.peek`) and its own voice is on, a
// second, listen-only connection joins with a peek token; it never asks
// for a microphone or publishes anything, and it leaves the moment the view
// stops saying so. Nobody else ever opens one.
import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick, shallowRef } from "vue";
import { createVoice, peekVoice } from "@/game/voice";
import type { RoomLike } from "@/game/voice/voiceClient";
import type { GameClient } from "@/game/client";
import type { Session } from "@/game/session";
import { PEEK_IDENTITY } from "../../../engine/index.ts";
import type { VoiceView } from "../../../engine/index.ts";

let rooms: FakeRoom[] = [];

class FakeRoom implements RoomLike {
  readonly remoteParticipants = new Map();
  connected = false;
  published = 0;
  readonly localParticipant = {
    setTrackSubscriptionPermissions: () => {},
    publishTrack: async () => {
      this.published++;
      return { trackSid: "TR" };
    },
    unpublishTrack: async () => {},
  };
  constructor() {
    rooms.push(this);
  }
  async connect() {
    this.connected = true;
  }
  async disconnect() {
    this.connected = false;
  }
  async startAudio() {}
  on() {
    return this;
  }
  removeAllListeners() {
    return this;
  }
}

const listener: VoiceView = {
  identity: "p1",
  canPublish: false, // no microphone to fake
  hearers: [],
  hearing: [],
  canPublishVideo: false,
  viewers: [],
  seeing: [],
  peek: null,
};
const NIGHT = { public: { phase: { time: "night", number: 1 } }, me: null };

let stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops) stop();
  stops = [];
  rooms = [];
});

const flush = async () => {
  for (let i = 0; i < 6; i++) {
    await nextTick();
    await new Promise((r) => setTimeout(r));
  }
};

function setup(voice: VoiceView = listener) {
  const view = shallowRef({ ...NIGHT, voice });
  const voiceToken = vi.fn(async (options?: { peek?: boolean }) => ({
    ok: true as const,
    url: "ws://lk",
    token: options?.peek ? "peek-jwt" : "jwt",
    identity: options?.peek ? PEEK_IDENTITY : "p1",
  }));
  const createMicrophone = vi.fn();
  const api = createVoice(
    { view } as unknown as GameClient,
    {
      state: shallowRef({
        mode: "remote",
        connected: true,
        voice: true,
        sessionId: "abc",
      }),
      voiceToken,
    } as unknown as Session,
    {
      createRoom: async () => new FakeRoom(),
      createMicrophone,
      audioContainer: () => document.createElement("div"),
    },
    { happened: () => true, next: () => () => {} },
  );
  stops.push(api.stop);
  return { api, view, voiceToken, createMicrophone };
}

const PEEK = {
  identity: PEEK_IDENTITY,
  hearing: ["p2", "st"],
  seeing: ["p2"],
};

describe("the Wraith's hidden connection (#395)", () => {
  it("is a listen-only view of the peek lists", () => {
    expect(peekVoice(listener)).toBeNull();
    expect(peekVoice(null)).toBeNull();
    expect(peekVoice({ ...listener, peek: PEEK })).toEqual({
      identity: PEEK_IDENTITY,
      canPublish: false,
      hearers: [],
      hearing: ["p2", "st"],
      canPublishVideo: false,
      viewers: [],
      seeing: ["p2"],
      peek: null,
    });
  });

  it("joins with a peek token while the view says so, and leaves when it doesn't", async () => {
    const t = setup();
    await flush();
    expect(t.api.state.value.status).toBe("on");
    expect(t.voiceToken).toHaveBeenCalledTimes(1);
    expect(rooms).toHaveLength(1);
    // listening in
    t.view.value = { ...NIGHT, voice: { ...listener, peek: PEEK } };
    await flush();
    expect(t.voiceToken).toHaveBeenLastCalledWith({ peek: true });
    expect(rooms).toHaveLength(2);
    expect(rooms[1].connected).toBe(true);
    // never a microphone, never anything published
    expect(t.createMicrophone).not.toHaveBeenCalled();
    expect(rooms[1].published).toBe(0);
    // eyes closed: gone
    t.view.value = { ...NIGHT, voice: listener };
    await flush();
    expect(rooms[1].connected).toBe(false);
    expect(rooms[0].connected).toBe(true);
  });

  it("never opens one for anyone else", async () => {
    const t = setup();
    await flush();
    t.view.value = { ...NIGHT, voice: { ...listener, hearing: ["p2"] } };
    await flush();
    expect(t.voiceToken).toHaveBeenCalledTimes(1);
    expect(t.voiceToken).not.toHaveBeenCalledWith({ peek: true });
    expect(rooms).toHaveLength(1);
  });

  it("goes when voice is left", async () => {
    const t = setup({ ...listener, peek: PEEK });
    await flush();
    expect(rooms).toHaveLength(2);
    t.api.leave();
    await flush();
    expect(rooms.every((r) => !r.connected)).toBe(true);
  });
});
