// Joining the game joins voice (#125, src/game/voice/index.ts): no join
// button. Voice starts at once if the page has had a user gesture, or else
// at the next one; once per session, and not again by itself after it
// stopped.
import { afterEach, describe, expect, it, vi } from "vitest";
import { nextTick, shallowRef } from "vue";
import { VoiceClient, createVoice, type Gesture } from "@/game/voice";
import type { GameClient } from "@/game/client";
import type { Session } from "@/game/session";
import type { VoiceView } from "../../../engine/index.ts";

const speaker: VoiceView = {
  identity: "p1",
  canPublish: false, // no microphone to fake
  hearers: [],
  hearing: [],
  canPublishVideo: false,
  viewers: [],
  seeing: [],
};

/** The rest of a view, as far as voice reads it: a day, no member. */
const DAY = { public: { phase: { time: "day", number: 1 } }, me: null };

function setup({
  gestured = false,
  voice = speaker as VoiceView | null,
  serverVoice = true,
} = {}) {
  const view = shallowRef({ ...DAY, voice });
  const state = shallowRef({
    mode: "remote",
    connected: true,
    voice: serverVoice,
    sessionId: "abc",
  });
  // the server says no: voice stops (off), which is all these tests need
  const voiceToken = vi.fn(async () => ({
    ok: false as const,
    error: "voice_disabled",
  }));
  let pending: (() => void) | null = null;
  let activated = gestured;
  const gesture: Gesture = {
    happened: () => activated,
    next(fn) {
      pending = fn;
      return () => {
        pending = null;
      };
    },
  };
  const voiceApi = createVoice(
    { view } as unknown as GameClient,
    { state, voiceToken } as unknown as Session,
    { createRoom: vi.fn(), createMicrophone: vi.fn() },
    gesture,
  );
  return {
    voice: voiceApi,
    view,
    state,
    voiceToken,
    /** The person clicks somewhere. */
    click() {
      activated = true;
      const fn = pending;
      pending = null;
      fn?.();
    },
    get waitingForGesture() {
      return pending !== null;
    },
  };
}

const flush = async () => {
  await nextTick();
  await new Promise((r) => setTimeout(r));
};

let stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops) stop();
  stops = [];
});

describe("joining the game joins voice", () => {
  it("starts at once when the page already had a gesture (the click that joined)", async () => {
    const t = setup({ gestured: true });
    stops.push(t.voice.stop);
    await flush();
    expect(t.voiceToken).toHaveBeenCalledTimes(1);
    expect(t.voice.waiting.value).toBe(false);
  });

  it("otherwise waits for the next click, e.g. claiming a seat", async () => {
    const t = setup();
    stops.push(t.voice.stop);
    await flush();
    expect(t.voiceToken).not.toHaveBeenCalled();
    expect(t.voice.waiting.value).toBe(true);
    expect(t.waitingForGesture).toBe(true);
    t.click();
    await flush();
    expect(t.voiceToken).toHaveBeenCalledTimes(1);
    expect(t.voice.waiting.value).toBe(false);
  });

  it("waits to be a member (a view with voice lists)", async () => {
    const t = setup({ gestured: true, voice: null });
    stops.push(t.voice.stop);
    await flush();
    expect(t.voiceToken).not.toHaveBeenCalled();
    t.view.value = { ...DAY, voice: speaker };
    await flush();
    expect(t.voiceToken).toHaveBeenCalledTimes(1);
  });

  it("doesn't start again by itself once voice stopped; join() rejoins", async () => {
    const t = setup({ gestured: true });
    stops.push(t.voice.stop);
    await flush();
    expect(t.voice.state.value.status).toBe("off");
    t.view.value = { ...DAY, voice: { ...speaker, hearing: ["p2"] } };
    await flush();
    expect(t.voiceToken).toHaveBeenCalledTimes(1);
    await t.voice.join();
    expect(t.voiceToken).toHaveBeenCalledTimes(2);
  });

  it("starts again in the next session", async () => {
    const t = setup({ gestured: true });
    stops.push(t.voice.stop);
    await flush();
    t.state.value = { ...t.state.value, sessionId: "xyz" };
    await flush();
    expect(t.voiceToken).toHaveBeenCalledTimes(2);
  });

  it("does nothing without voice on the server", async () => {
    const t = setup({ gestured: true, serverVoice: false });
    stops.push(t.voice.stop);
    await flush();
    t.view.value = { ...DAY, voice: { ...speaker } };
    await flush();
    expect(t.voiceToken).not.toHaveBeenCalled();
    expect(t.voice.waiting.value).toBe(false);
  });
});

describe("per-person volumes (#306)", () => {
  it("passes the viewer's volumes to the voice client, now and on every change", async () => {
    const setVolumes = vi.spyOn(VoiceClient.prototype, "setVolumes");
    const volumes = shallowRef<Record<string, number>>({ p2: 150 });
    const voice = createVoice(
      { view: shallowRef({ ...DAY, voice: null }) } as unknown as GameClient,
      {
        state: shallowRef({ mode: "local", connected: false, voice: false }),
        voiceToken: vi.fn(),
      } as unknown as Session,
      { createRoom: vi.fn(), createMicrophone: vi.fn() },
      { happened: () => false, next: () => () => {} },
      volumes,
    );
    stops.push(voice.stop);
    expect(setVolumes).toHaveBeenLastCalledWith({ p2: 150 });
    volumes.value = { p2: 0, st: 40 };
    await nextTick();
    expect(setVolumes).toHaveBeenLastCalledWith({ p2: 0, st: 40 });
    voice.stop();
    volumes.value = {};
    await nextTick();
    expect(setVolumes).toHaveBeenCalledTimes(2);
    setVolumes.mockRestore();
  });
});
