// Push to talk in the voice client (#303, src/game/voice/voiceClient.ts
// setPushToTalk / setTalking): the microphone stays published and muted
// unless held, a release lingers PTT_RELEASE_MS, deafen wins, reconnects
// and restarts never leave it open, and the latest press or release wins.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VoiceView } from "../../../engine/index.ts";
import {
  EVENTS,
  PTT_RELEASE_MS,
  VoiceClient,
  type MicrophoneLike,
  type RoomLike,
  type TrackPermission,
} from "@/game/voice/voiceClient";
import type {
  AppliedProcessing,
  BrowserProcessing,
} from "@/game/voice/audioSettings";

type Log = string[];
let log: Log;
let rooms: FakeRoom[];
let mics: FakeMic[];
let micError: Error | null;
/** Mutes and unmutes wait for `settle()` (LiveKit's are async). */
let deferred: boolean;

class FakeRoom implements RoomLike {
  readonly remoteParticipants = new Map();
  readonly listeners = new Map<string, ((...args: unknown[]) => void)[]>();
  published: MicrophoneLike[] = [];
  permissions: TrackPermission[][] = [];
  readonly localParticipant = {
    setTrackSubscriptionPermissions: (_: boolean, list: TrackPermission[]) => {
      this.permissions.push(list);
      log.push("allow");
    },
    publishTrack: async (track: MicrophoneLike) => {
      this.published.push(track);
      log.push(`publish ${track.isMuted ? "muted" : "open"}`);
      return { trackSid: "TR_mic" };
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
  /** The microphone sids p2 may take now. */
  allowedFor(identity: string) {
    return this.permissions
      .at(-1)
      ?.find((p) => p.participantIdentity === identity)?.allowedTrackSids;
  }
}

class FakeMic implements MicrophoneLike {
  isMuted = false;
  stopped = false;
  pending: (() => void)[] = [];
  /** A restart (setProcessing) that waits, and what it leaves behind. */
  restartGate: Promise<void> | null = null;
  restartUnmutes = false;
  #change(muted: boolean) {
    log.push(muted ? "mute" : "unmute");
    if (!deferred) {
      this.isMuted = muted;
      return Promise.resolve();
    }
    return new Promise<void>((resolve) =>
      this.pending.push(() => {
        this.isMuted = muted;
        resolve();
      }),
    );
  }
  mute() {
    return this.#change(true);
  }
  unmute() {
    return this.#change(false);
  }
  stop() {
    this.stopped = true;
  }
  appliedProcessing(): AppliedProcessing {
    return {};
  }
  async setProcessing(p: BrowserProcessing): Promise<AppliedProcessing> {
    log.push("restart");
    if (this.restartGate) await this.restartGate;
    // a restart that came back sending, whatever the mute said
    if (this.restartUnmutes) this.isMuted = false;
    return { ...p };
  }
  async setEffects(e: { denoise: boolean }) {
    log.push(e.denoise ? "rnnoise" : "no rnnoise");
    return { denoising: e.denoise, failed: false };
  }
}

const player = (over: Partial<VoiceView> = {}): VoiceView => ({
  identity: "p1",
  canPublish: true,
  hearers: ["p2", "st"],
  hearing: ["p2", "st"],
  canPublishVideo: false,
  viewers: [],
  seeing: [],
  ...over,
});

const spectator = (): VoiceView => ({
  ...player(),
  identity: "listener:1",
  canPublish: false,
  hearers: [],
});

function setup(initial: VoiceView = player()) {
  const client = new VoiceClient({
    token: async () => ({
      ok: true,
      url: "ws://lk",
      token: "jwt",
      identity: initial.identity!,
    }),
    createRoom: () => {
      const r = new FakeRoom();
      rooms.push(r);
      return r;
    },
    createMicrophone: async () => {
      log.push("mic");
      if (micError) throw micError;
      const mic = new FakeMic();
      mics.push(mic);
      return mic;
    },
    retryDelayMs: () => 1000,
  });
  client.update(initial);
  return client;
}

const room = () => rooms[rooms.length - 1];
const mic = () => mics[mics.length - 1];
/** Let every pending mute and unmute finish, in order, and their sequels. */
async function settle() {
  for (let i = 0; i < 20; i++) {
    const all = mics.flatMap((m) => m.pending.splice(0));
    for (const done of all) done();
    await Promise.resolve();
    await Promise.resolve();
  }
}

beforeEach(() => {
  log = [];
  rooms = [];
  mics = [];
  micError = null;
  deferred = false;
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("push to talk (#303)", () => {
  it("joins with the microphone published already muted", async () => {
    const client = setup();
    await client.setPushToTalk(true);
    await client.join();
    expect(log).toContain("publish muted");
    expect(log).not.toContain("publish open");
    expect(log.indexOf("mute")).toBeLessThan(log.indexOf("publish muted"));
    expect(mic().isMuted).toBe(true);
    expect(client.state.value).toMatchObject({
      status: "on",
      pushToTalk: true,
      muted: true,
      talking: false,
    });
  });

  it("sends while held and stops on release, keeping the same published track", async () => {
    vi.useFakeTimers();
    const client = setup();
    await client.setPushToTalk(true);
    await client.join();
    await client.setTalking(true);
    expect(mic().isMuted).toBe(false);
    expect(client.state.value).toMatchObject({ muted: false, talking: true });
    expect(room().published).toHaveLength(1);
    expect(room().allowedFor("p2")).toEqual(["TR_mic"]);

    // the release tail: still sending for PTT_RELEASE_MS
    await client.setTalking(false);
    expect(mic().isMuted).toBe(false);
    await vi.advanceTimersByTimeAsync(PTT_RELEASE_MS - 1);
    expect(mic().isMuted).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(mic().isMuted).toBe(true);
    expect(client.state.value).toMatchObject({ muted: true, talking: false });
    expect(room().published).toHaveLength(1);
    expect(log.filter((l) => l.startsWith("publish"))).toHaveLength(1);
  });

  it("a press within the release tail keeps sending, with no gap", async () => {
    vi.useFakeTimers();
    const client = setup();
    await client.setPushToTalk(true);
    await client.join();
    await client.setTalking(true);
    await client.setTalking(false);
    await vi.advanceTimersByTimeAsync(PTT_RELEASE_MS / 2);
    await client.setTalking(true);
    await vi.advanceTimersByTimeAsync(PTT_RELEASE_MS * 2);
    expect(mic().isMuted).toBe(false);
    expect(log.filter((l) => l === "mute")).toHaveLength(1); // the join's
  });

  it("an immediate release (focus lost) stops at once", async () => {
    vi.useFakeTimers();
    const client = setup();
    await client.setPushToTalk(true);
    await client.join();
    await client.setTalking(true);
    await client.setTalking(false);
    // the window lost focus during the tail: no waiting for it
    await client.setTalking(false, { immediate: true });
    expect(mic().isMuted).toBe(true);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("does nothing on a press while deafened (deafen wins)", async () => {
    const client = setup();
    await client.setPushToTalk(true);
    await client.join();
    await client.setDeafened(true);
    await client.setTalking(true);
    expect(mic().isMuted).toBe(true);
    expect(client.state.value).toMatchObject({ muted: true, talking: false });
  });

  it("deafening while held stops sending, and undeafening doesn't open it", async () => {
    const client = setup();
    await client.setPushToTalk(true);
    await client.join();
    await client.setTalking(true);
    await client.setDeafened(true);
    expect(mic().isMuted).toBe(true);
    expect(client.state.value.talking).toBe(false);
    await client.setDeafened(false);
    expect(mic().isMuted).toBe(true);
    expect(client.state.value.muted).toBe(true);
    // a new press works again
    await client.setTalking(true);
    expect(mic().isMuted).toBe(false);
  });

  it("turning it on mutes; turning it off goes back to the open-mic choice", async () => {
    const client = setup();
    await client.join();
    expect(mic().isMuted).toBe(false);
    await client.setPushToTalk(true);
    expect(mic().isMuted).toBe(true);
    expect(client.state.value.muted).toBe(true);
    await client.setPushToTalk(false);
    expect(mic().isMuted).toBe(false);
    expect(client.state.value.muted).toBe(false);

    // muted by choice before: still muted after
    await client.setMuted(true);
    await client.setPushToTalk(true);
    await client.setTalking(true);
    expect(mic().isMuted).toBe(false);
    await client.setPushToTalk(false);
    expect(mic().isMuted).toBe(true);
    expect(client.state.value).toMatchObject({
      muted: true,
      talking: false,
      pushToTalk: false,
    });
  });

  it("ignores mute toggles while on (the key is held instead)", async () => {
    const client = setup();
    await client.setPushToTalk(true);
    await client.join();
    await client.setMuted(false);
    expect(mic().isMuted).toBe(true);
  });

  it("deafened, then push to talk turned off, keeps the deafen's mute", async () => {
    const client = setup();
    await client.join();
    await client.setPushToTalk(true);
    await client.setDeafened(true);
    await client.setPushToTalk(false);
    expect(mic().isMuted).toBe(true);
    await client.setDeafened(false);
    expect(mic().isMuted).toBe(false);
  });

  it("held through a reconnect: silent meanwhile, sending again once the allow list is back", async () => {
    const client = setup();
    await client.setPushToTalk(true);
    await client.join();
    await client.setTalking(true);
    room().emit(EVENTS.Reconnecting);
    expect(mic().isMuted).toBe(true);
    expect(client.state.value.talking).toBe(false);
    log.length = 0;
    room().emit(EVENTS.Reconnected);
    await settle();
    expect(log).toEqual(["allow", "unmute"]);
    expect(mic().isMuted).toBe(false);
    expect(client.state.value).toMatchObject({ status: "on", talking: true });
  });

  it("released during a reconnect: stays muted after it", async () => {
    const client = setup();
    await client.setPushToTalk(true);
    await client.join();
    await client.setTalking(true);
    room().emit(EVENTS.Reconnecting);
    await client.setTalking(false, { immediate: true });
    room().emit(EVENTS.Reconnected);
    await settle();
    expect(mic().isMuted).toBe(true);
    expect(client.state.value).toMatchObject({ muted: true, talking: false });
  });

  it("a press during a reconnect waits for it", async () => {
    const client = setup();
    await client.setPushToTalk(true);
    await client.join();
    room().emit(EVENTS.Reconnecting);
    await client.setTalking(true);
    expect(mic().isMuted).toBe(true);
    room().emit(EVENTS.Reconnected);
    await settle();
    expect(mic().isMuted).toBe(false);
  });

  describe("races (LiveKit's mute and unmute take time)", () => {
    beforeEach(() => {
      deferred = true;
    });

    it("press, release, press before anything finishes: ends sending", async () => {
      const client = setup();
      await client.setPushToTalk(true);
      const joined = client.join();
      await settle();
      await joined;
      void client.setTalking(true);
      void client.setTalking(false, { immediate: true });
      void client.setTalking(true);
      await settle();
      expect(mic().isMuted).toBe(false);
      expect(client.state.value).toMatchObject({ muted: false, talking: true });
    });

    it("a quick press and release ends muted", async () => {
      const client = setup();
      await client.setPushToTalk(true);
      const joined = client.join();
      await settle();
      await joined;
      void client.setTalking(true);
      await Promise.resolve();
      await Promise.resolve();
      void client.setTalking(false, { immediate: true });
      await settle();
      expect(mic().isMuted).toBe(true);
      expect(client.state.value).toMatchObject({ muted: true, talking: false });
      // one step at a time: never two at once
      expect(log.filter((l) => l === "unmute").length).toBeLessThanOrEqual(1);
    });
  });

  it("does nothing for spectators", async () => {
    const client = setup(spectator());
    await client.setPushToTalk(true);
    await client.join();
    await client.setTalking(true);
    expect(log).not.toContain("mic");
    expect(client.state.value).toMatchObject({ muted: true, talking: false });
  });

  it("does nothing when it's off", async () => {
    const client = setup();
    await client.join();
    await client.setMuted(true);
    await client.setTalking(true);
    expect(mic().isMuted).toBe(true);
  });

  it("is kept across leaving and rejoining; a hold isn't", async () => {
    const client = setup();
    await client.setPushToTalk(true);
    await client.join();
    await client.setTalking(true);
    client.leave();
    expect(client.state.value).toMatchObject({
      status: "off",
      pushToTalk: true,
      talking: false,
    });
    await client.join();
    expect(mic().isMuted).toBe(true);
    expect(log.filter((l) => l.startsWith("publish"))).toEqual([
      "publish muted",
      "publish muted",
    ]);
  });

  it("a first press asks for a microphone refused before; let go during the prompt, it goes out muted", async () => {
    micError = new Error("denied");
    const client = setup();
    await client.setPushToTalk(true);
    await client.join();
    expect(client.state.value.error).toBe("mic_denied");
    micError = null;
    const pressed = client.setTalking(true);
    await client.setTalking(false, { immediate: true });
    await pressed;
    expect(log).toContain("publish muted");
    expect(mic().isMuted).toBe(true);
    await client.setTalking(true);
    expect(mic().isMuted).toBe(false);
    expect(client.state.value.error).toBe(null);
  });

  it("a press while the first press's prompt is open asks only once", async () => {
    micError = new Error("denied");
    const client = setup();
    await client.setPushToTalk(true);
    await client.join();
    micError = null;
    log.length = 0;
    await Promise.all([client.setTalking(true), client.setTalking(true)]);
    expect(log.filter((l) => l === "mic")).toHaveLength(1);
    expect(mic().isMuted).toBe(false);
  });

  describe("a processing change restarting the track (#304)", () => {
    it("enhanced noise suppression on (a processor, then a restart) never leaves it sending when idle", async () => {
      const client = setup();
      await client.setPushToTalk(true);
      await client.join();
      await new Promise((r) => setTimeout(r, 0));
      mic().restartUnmutes = true;
      log.length = 0;
      await client.setMicProcessing({
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        inputGain: 100,
        enhancedNoiseSuppression: true,
      });
      // RNNoise goes on, then the browser's noise suppression off
      expect(log.filter((l) => l === "rnnoise" || l === "restart")).toEqual([
        "rnnoise",
        "restart",
      ]);
      expect(mic().isMuted).toBe(true);
      expect(client.state.value.muted).toBe(true);
      // and talking still works through it
      await client.setTalking(true);
      expect(mic().isMuted).toBe(false);
    });

    it("never leaves it sending when idle", async () => {
      const client = setup();
      await client.setPushToTalk(true);
      await client.join();
      mic().restartUnmutes = true;
      await client.setMicProcessing({
        echoCancellation: false,
        noiseSuppression: true,
        autoGainControl: true,
        inputGain: 100,
        enhancedNoiseSuppression: false,
      });
      expect(log).toContain("restart");
      expect(mic().isMuted).toBe(true);
    });

    it("a press during the restart still sends after it", async () => {
      const client = setup();
      await client.setPushToTalk(true);
      await client.join();
      let open!: () => void;
      mic().restartGate = new Promise((r) => (open = r));
      const changing = client.setMicProcessing({
        echoCancellation: false,
        noiseSuppression: true,
        autoGainControl: true,
        inputGain: 100,
        enhancedNoiseSuppression: false,
      });
      await Promise.resolve();
      await client.setTalking(true);
      // and a release during the restart wins too
      await client.setTalking(false, { immediate: true });
      mic().isMuted = false; // the restarted track came back open
      open();
      await changing;
      expect(mic().isMuted).toBe(true);
      await client.setTalking(true);
      expect(mic().isMuted).toBe(false);
    });
  });
});
