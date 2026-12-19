// The voice client and the microphone's processing (#304, #305,
// src/game/voice/voiceClient.ts setMicProcessing): changed live on the
// published microphone, never republished, one change at a time, and the
// input gain put on after every publish.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VoiceView } from "../../../engine/index.ts";
import {
  EVENTS,
  VoiceClient,
  type MicrophoneLike,
  type RoomLike,
} from "@/game/voice/voiceClient";
import { shallowRef } from "vue";
import { createVoice, useVoice } from "@/game/voice";
import type { GameClient } from "@/game/client";
import type { Session } from "@/game/session";
import {
  DEFAULT_MIC_PROCESSING,
  VOICE_PREFS_KEY,
  type AppliedProcessing,
  type BrowserProcessing,
  type MicProcessing,
} from "@/game/voice/audioSettings";
import type { MicEffects } from "@/game/voice/micProcessing";

class FakeRoom implements RoomLike {
  readonly remoteParticipants = new Map();
  readonly listeners = new Map<string, ((...args: unknown[]) => void)[]>();
  published: MicrophoneLike[] = [];
  readonly localParticipant = {
    setTrackSubscriptionPermissions: () => {},
    publishTrack: async (track: MicrophoneLike) => {
      this.published.push(track);
      log.push("publish");
      return { trackSid: `TR_${this.published.length}` };
    },
    unpublishTrack: async () => {
      log.push("unpublish");
    },
  };
  async connect() {}
  async disconnect() {}
  async startAudio() {}
  on(event: string, listener: (...args: unknown[]) => void) {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event)!.push(listener);
    return this;
  }
  removeAllListeners() {
    this.listeners.clear();
    return this;
  }
  emit(event: string, ...args: unknown[]) {
    for (const l of this.listeners.get(event) ?? []) l(...args);
  }
}

/** A microphone whose browser applies what it's asked, unless told not to. */
class FakeMic implements MicrophoneLike {
  isMuted = false;
  stopped = false;
  applied: AppliedProcessing;
  /** What the browser keeps regardless (a switch it ignores). */
  stuck: AppliedProcessing = {};
  /** Resolves a pending setProcessing, when `hold` is on. */
  hold = false;
  release: (() => void)[] = [];
  readonly created: BrowserProcessing;
  constructor(created: BrowserProcessing) {
    this.created = created;
    this.applied = { ...created };
  }
  async mute() {
    this.isMuted = true;
  }
  async unmute() {
    this.isMuted = false;
  }
  stop() {
    this.stopped = true;
  }
  appliedProcessing() {
    return { ...this.applied, ...this.stuck };
  }
  async setProcessing(p: BrowserProcessing) {
    log.push(`process ${JSON.stringify(p)}`);
    if (this.hold) await new Promise<void>((r) => this.release.push(r));
    log.push("processed");
    this.applied = { ...p };
    return this.appliedProcessing();
  }
  /** Enhanced noise suppression won't load or start here. */
  denoiseFails = false;
  async setEffects({ inputGain, denoise }: MicEffects) {
    log.push(`gain ${inputGain}${denoise ? " rnnoise" : ""}`);
    const failed = denoise && this.denoiseFails;
    return { denoising: denoise && !failed, failed };
  }
}

const player = (over: Partial<VoiceView> = {}): VoiceView => ({
  identity: "p1",
  canPublish: true,
  hearers: ["p2"],
  hearing: ["p2"],
  canPublishVideo: false,
  viewers: [],
  seeing: [],
  ...over,
});

let log: string[];
let rooms: FakeRoom[];
let mics: FakeMic[];
/** createMicrophone refuses this many more times. */
let refusals: number;
/** New microphones can't start enhanced noise suppression. */
let denoiseBroken: boolean;

function setup(view: VoiceView, processing?: MicProcessing) {
  const client = new VoiceClient({
    token: async () => ({
      ok: true,
      url: "ws://lk",
      token: "jwt",
      identity: view.identity!,
    }),
    createRoom: () => {
      const room = new FakeRoom();
      rooms.push(room);
      return room;
    },
    createMicrophone: async (p) => {
      log.push(`mic ${JSON.stringify(p)}`);
      if (refusals > 0) {
        refusals--;
        throw new Error("NotAllowedError");
      }
      const mic = new FakeMic(p);
      mic.denoiseFails = denoiseBroken;
      mics.push(mic);
      return mic;
    },
    audioContainer: () => document.createElement("div"),
    retryDelayMs: () => 1000,
    processing,
  });
  client.update(view);
  return client;
}

const flush = () => new Promise((r) => setTimeout(r, 0));
const noNS = { ...DEFAULT_MIC_PROCESSING, noiseSuppression: false };
const switches = (p: MicProcessing): BrowserProcessing => ({
  echoCancellation: p.echoCancellation,
  noiseSuppression: p.noiseSuppression,
  autoGainControl: p.autoGainControl,
});

beforeEach(() => {
  log = [];
  rooms = [];
  mics = [];
  refusals = 0;
  denoiseBroken = false;
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("the microphone's processing", () => {
  it("creates the microphone with the saved settings, and shows what the browser applied", async () => {
    const client = setup(player(), noNS);
    await client.join();
    expect(mics[0].created).toEqual(switches(noNS));
    expect(client.state.value.micProcessing).toEqual(switches(noNS));
  });

  it("without a microphone only stores the change, for the next one", async () => {
    const client = setup(player());
    await client.setMicProcessing(noNS);
    expect(log).toEqual([]);
    expect(client.micProcessing).toEqual(noNS);
    await client.join();
    expect(mics[0].created).toEqual(switches(noNS));
    // nothing to change on a microphone made that way
    expect(log.filter((l) => l.startsWith("process"))).toEqual([]);
  });

  it("changes the live microphone, without republishing it", async () => {
    const client = setup(player());
    await client.join();
    await flush();
    log = [];
    await client.setMicProcessing(noNS);
    expect(log).toEqual([
      `process ${JSON.stringify(switches(noNS))}`,
      "processed",
    ]);
    expect(rooms[0].published).toEqual([mics[0]]);
    expect(mics).toHaveLength(1);
    expect(client.state.value).toMatchObject({
      status: "on",
      micProcessing: switches(noNS),
      micProcessingBusy: false,
    });
  });

  it("shows what the browser kept, when it didn't do as asked", async () => {
    const client = setup(player());
    await client.join();
    mics[0].stuck = { echoCancellation: true };
    await client.setMicProcessing({
      ...DEFAULT_MIC_PROCESSING,
      echoCancellation: false,
    });
    expect(client.state.value.micProcessing?.echoCancellation).toBe(true);
  });

  it("is busy while a change goes in", async () => {
    const client = setup(player());
    await client.join();
    mics[0].hold = true;
    const done = client.setMicProcessing(noNS);
    expect(client.state.value.micProcessingBusy).toBe(true);
    await flush();
    mics[0].release.shift()!();
    await done;
    expect(client.state.value.micProcessingBusy).toBe(false);
  });

  it("applies changes one at a time, skipping those superseded: the last wins", async () => {
    const client = setup(player());
    await client.join();
    await flush();
    log = [];
    const mic = mics[0];
    mic.hold = true;
    const first = client.setMicProcessing(noNS);
    await flush();
    const second = client.setMicProcessing({
      ...noNS,
      echoCancellation: false,
    });
    const third = client.setMicProcessing({
      ...noNS,
      autoGainControl: false,
    });
    await flush();
    // the first is still going in: nothing runs alongside it
    expect(log).toEqual([`process ${JSON.stringify(switches(noNS))}`]);
    mic.release.shift()!();
    await flush();
    mic.release.shift()!();
    await Promise.all([first, second, third]);
    expect(log).toEqual([
      `process ${JSON.stringify(switches(noNS))}`,
      "processed",
      `process ${JSON.stringify(switches({ ...noNS, autoGainControl: false }))}`,
      "processed",
    ]);
    expect(client.state.value.micProcessing?.autoGainControl).toBe(false);
  });

  it("keeps a muted microphone muted", async () => {
    const client = setup(player());
    await client.join();
    await client.setMuted(true);
    await client.setMicProcessing(noNS);
    expect(mics[0].isMuted).toBe(true);
    expect(client.state.value.muted).toBe(true);
  });

  it("drops a change that finishes after leaving, and the next join uses it", async () => {
    const client = setup(player());
    await client.join();
    mics[0].hold = true;
    const done = client.setMicProcessing(noNS);
    await flush();
    client.leave();
    mics[0].release.shift()!();
    await done;
    expect(client.state.value.micProcessing).toBeNull();
    await client.join();
    expect(mics[1].created).toEqual(switches(noNS));
  });

  it("a gain-only change doesn't touch the browser's switches", async () => {
    const client = setup(player());
    await client.join();
    await flush();
    log = [];
    await client.setMicProcessing({
      ...DEFAULT_MIC_PROCESSING,
      inputGain: 150,
    });
    expect(log).toEqual(["gain 150"]);
  });
});

describe("the input gain (#305)", () => {
  it("isn't put on at 100 %", async () => {
    const client = setup(player());
    await client.join();
    await flush();
    expect(log.filter((l) => l.startsWith("gain"))).toEqual([]);
  });

  it("goes on after the microphone is published, and again after a rejoin", async () => {
    vi.useFakeTimers();
    const client = setup(player(), {
      ...DEFAULT_MIC_PROCESSING,
      inputGain: 60,
    });
    await client.join();
    await vi.advanceTimersByTimeAsync(0);
    expect(log.indexOf("gain 60")).toBeGreaterThan(log.indexOf("publish"));
    // LiveKit gives up; we join again with a new microphone
    log = [];
    rooms[0].emit(EVENTS.Disconnected, 0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(mics).toHaveLength(2);
    expect(log.filter((l) => l === "publish" || l.startsWith("gain"))).toEqual([
      "publish",
      "gain 60",
    ]);
  });

  it("goes on a microphone published later, when first unmuted", async () => {
    const client = setup(player(), {
      ...DEFAULT_MIC_PROCESSING,
      inputGain: 60,
    });
    refusals = 1;
    await client.join();
    await flush();
    expect(client.state.value).toMatchObject({
      error: "mic_denied",
      micProcessing: null,
    });
    log = [];
    await client.setMuted(false);
    await flush();
    expect(log).toEqual([
      `mic ${JSON.stringify(switches(DEFAULT_MIC_PROCESSING))}`,
      "publish",
      "gain 60",
    ]);
    expect(client.state.value.micProcessing).toEqual(
      switches(DEFAULT_MIC_PROCESSING),
    );
  });

  it("isn't used by a spectator, who has no microphone", async () => {
    const client = setup(
      player({ identity: "listener:1", canPublish: false, hearers: [] }),
    );
    await client.join();
    await client.setMicProcessing({ ...noNS, inputGain: 150 });
    expect(log).toEqual([]);
    expect(client.state.value.micProcessing).toBeNull();
  });
});

describe("enhanced noise suppression (#304)", () => {
  const enhanced = {
    ...DEFAULT_MIC_PROCESSING,
    enhancedNoiseSuppression: true,
  };
  const process = (p: BrowserProcessing) => `process ${JSON.stringify(p)}`;

  it("isn't loaded or put on unless wanted", async () => {
    const client = setup(player());
    await client.join();
    await flush();
    expect(log.filter((l) => l.startsWith("gain"))).toEqual([]);
  });

  it("starts a microphone with the browser's noise suppression off, and goes on after publishing", async () => {
    const client = setup(player(), enhanced);
    await client.join();
    await flush();
    expect(mics[0].created).toEqual(switches(noNS));
    expect(log.indexOf("gain 100 rnnoise")).toBeGreaterThan(
      log.indexOf("publish"),
    );
    // the switches were right from the start: nothing restarted
    expect(log.filter((l) => l.startsWith("process"))).toEqual([]);
    expect(client.state.value.enhancedNoiseFailed).toBe(false);
  });

  it("turned on live: RNNoise goes on before the browser's goes off", async () => {
    const client = setup(player());
    await client.join();
    await flush();
    log = [];
    await client.setMicProcessing(enhanced);
    expect(log).toEqual([
      "gain 100 rnnoise",
      process(switches(noNS)),
      "processed",
    ]);
    expect(rooms[0].published).toEqual([mics[0]]);
  });

  it("turned off live: the browser's comes back on before RNNoise goes", async () => {
    const client = setup(player(), enhanced);
    await client.join();
    await flush();
    log = [];
    await client.setMicProcessing({ ...DEFAULT_MIC_PROCESSING });
    expect(log).toEqual([
      process(switches(DEFAULT_MIC_PROCESSING)),
      "processed",
      "gain 100",
    ]);
  });

  it("with the gain: one processor carrying both", async () => {
    const client = setup(player(), { ...enhanced, inputGain: 150 });
    await client.join();
    await flush();
    expect(log.filter((l) => l.startsWith("gain"))).toEqual([
      "gain 150 rnnoise",
    ]);
  });

  it("keeps the browser's noise suppression off when they had it off anyway", async () => {
    const client = setup(player(), noNS);
    await client.join();
    await flush();
    log = [];
    await client.setMicProcessing({ ...noNS, enhancedNoiseSuppression: true });
    expect(log).toEqual(["gain 100 rnnoise"]);
  });

  it("when it can't start, the browser's stands in, and it says so; off and on tries again", async () => {
    const client = setup(player());
    await client.join();
    await flush();
    mics[0].denoiseFails = true;
    log = [];
    await client.setMicProcessing(enhanced);
    // the browser's noise suppression was never turned off
    expect(log).toEqual(["gain 100 rnnoise"]);
    expect(client.state.value.enhancedNoiseFailed).toBe(true);
    // a gain change doesn't try it again
    log = [];
    await client.setMicProcessing({ ...enhanced, inputGain: 120 });
    expect(log).toEqual(["gain 120 rnnoise"]);
    // off: no failure to show; on again: a new try
    await client.setMicProcessing({ ...DEFAULT_MIC_PROCESSING });
    expect(client.state.value.enhancedNoiseFailed).toBe(false);
    mics[0].denoiseFails = false;
    log = [];
    await client.setMicProcessing(enhanced);
    expect(log).toEqual([
      "gain 100 rnnoise",
      process(switches(noNS)),
      "processed",
    ]);
    expect(client.state.value.enhancedNoiseFailed).toBe(false);
  });

  it("failing on a new microphone (made with the browser's off) turns the browser's back on", async () => {
    denoiseBroken = true;
    const client = setup(player(), enhanced);
    await client.join();
    await flush();
    expect(mics[0].created).toEqual(switches(noNS));
    expect(
      log.filter((l) => /^(publish|gain|process)/.test(l) || l === "processed"),
    ).toEqual([
      "publish",
      "gain 100 rnnoise",
      process(switches(DEFAULT_MIC_PROCESSING)),
      "processed",
    ]);
    expect(client.state.value.enhancedNoiseFailed).toBe(true);
    // the next microphone starts with the browser's on
    client.leave();
    await client.join();
    await flush();
    expect(mics[1].created).toEqual(switches(DEFAULT_MIC_PROCESSING));
  });

  it("goes on again after a rejoin", async () => {
    vi.useFakeTimers();
    const client = setup(player(), enhanced);
    await client.join();
    await vi.advanceTimersByTimeAsync(0);
    log = [];
    rooms[0].emit(EVENTS.Disconnected, 0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(mics).toHaveLength(2);
    expect(log.filter((l) => l === "publish" || l.startsWith("gain"))).toEqual([
      "publish",
      "gain 100 rnnoise",
    ]);
  });
});

describe("useVoice (index.ts)", () => {
  afterEach(() => useVoice().setMicProcessing({ ...DEFAULT_MIC_PROCESSING }));

  it("saves the settings in this browser, outside a game too", async () => {
    await useVoice().setMicProcessing(noNS);
    expect(useVoice().micProcessing.value).toEqual(noNS);
    expect(JSON.parse(localStorage.getItem(VOICE_PREFS_KEY)!)).toEqual({
      noiseSuppression: false,
    });
  });

  it("hands the saved settings to the voice client, and later changes to its microphone", async () => {
    await useVoice().setMicProcessing(noNS);
    const created: BrowserProcessing[] = [];
    const voice = createVoice(
      {
        view: shallowRef({
          public: { phase: { time: "day", number: 1 } },
          me: null,
          voice: player(),
        }),
      } as unknown as GameClient,
      {
        state: shallowRef({ mode: "offline", connected: false }),
        voiceToken: async () => ({
          ok: true,
          url: "ws://lk",
          token: "jwt",
          identity: "p1",
        }),
      } as unknown as Session,
      {
        createRoom: () => new FakeRoom(),
        createMicrophone: async (p) => {
          created.push(p);
          const mic = new FakeMic(p);
          mics.push(mic);
          return mic;
        },
        audioContainer: () => document.createElement("div"),
      },
    );
    try {
      // as after the private setup (#308): join with the mic on
      await voice.join({ muted: false });
      expect(created).toEqual([switches(noNS)]);
      await voice.setMicProcessing({ ...noNS, echoCancellation: false });
      expect(voice.state.value.micProcessing).toMatchObject({
        echoCancellation: false,
      });
      expect(voice.micProcessing.value.echoCancellation).toBe(false);
    } finally {
      voice.stop();
    }
  });

  describe("push to talk (#303)", () => {
    afterEach(() => useVoice().setPushToTalk(false));

    const start = () =>
      createVoice(
        {
          view: shallowRef({
            public: { phase: { time: "day", number: 1 } },
            me: null,
            voice: player(),
          }),
        } as unknown as GameClient,
        {
          state: shallowRef({ mode: "offline", connected: false }),
          voiceToken: async () => ({
            ok: true,
            url: "ws://lk",
            token: "jwt",
            identity: "p1",
          }),
        } as unknown as Session,
        {
          createRoom: () => new FakeRoom(),
          createMicrophone: async (p) => {
            const mic = new FakeMic(p);
            mics.push(mic);
            return mic;
          },
          audioContainer: () => document.createElement("div"),
        },
      );

    it("is saved in this browser, outside a game too, keeping the processing", async () => {
      await useVoice().setMicProcessing(noNS);
      await useVoice().setPushToTalk(true);
      expect(useVoice().pushToTalk.value).toBe(true);
      expect(JSON.parse(localStorage.getItem(VOICE_PREFS_KEY)!)).toEqual({
        noiseSuppression: false,
        pushToTalk: true,
      });
    });

    it("starts a voice client in push to talk as saved, and follows a change", async () => {
      await useVoice().setPushToTalk(true);
      const voice = start();
      try {
        expect(voice.state.value.pushToTalk).toBe(true);
        await voice.join({ muted: false });
        expect(mics.at(-1)!.isMuted).toBe(true);
        await voice.setTalking(true);
        expect(mics.at(-1)!.isMuted).toBe(false);
        await voice.setTalking(false, { immediate: true });
        expect(mics.at(-1)!.isMuted).toBe(true);
        await voice.setPushToTalk(false);
        expect(voice.pushToTalk.value).toBe(false);
        expect(voice.state.value.pushToTalk).toBe(false);
        expect(mics.at(-1)!.isMuted).toBe(false);
        expect(localStorage.getItem(VOICE_PREFS_KEY)).toBeNull();
      } finally {
        voice.stop();
      }
    });
  });
});
