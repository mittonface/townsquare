// The private setup before voice first starts (#308, src/game/voice/index.ts):
// someone who may speak and hasn't done the setup in this browser gets it
// before any microphone is asked for; its buttons join with the mic on or
// muted; spectators are never held up; a chosen device that's gone brings
// the setup back; and devices plugged in or out are followed live.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, shallowRef } from "vue";
import { createVoice, useVoice } from "@/game/voice";
import type { MicrophoneLike, RoomLike } from "@/game/voice/voiceClient";
import type { MediaDevicesLike } from "@/game/voice/devices";
import { writeSetupDone } from "@/game/voice/devices";
import type { GameClient } from "@/game/client";
import type { Session } from "@/game/session";
import type { VoiceView } from "../../../engine/index.ts";

let log: string[];
let mics: FakeMic[];

class FakeRoom implements RoomLike {
  readonly remoteParticipants = new Map();
  readonly localParticipant = {
    setTrackSubscriptionPermissions: () => {},
    publishTrack: async (track: MicrophoneLike) => {
      log.push(`publish ${track.isMuted ? "muted" : "open"}`);
      return { trackSid: "TR_mic" };
    },
    unpublishTrack: async () => {},
  };
  async connect() {}
  async disconnect() {}
  async startAudio() {}
  on() {
    return this;
  }
  removeAllListeners() {
    return this;
  }
}

class FakeMic implements MicrophoneLike {
  isMuted = false;
  device: string | undefined;
  restarts: { deviceId?: { exact?: string } }[] = [];
  constructor(device: string | undefined) {
    this.device = device;
  }
  async mute() {
    this.isMuted = true;
  }
  async unmute() {
    this.isMuted = false;
  }
  stop() {}
  async restartTrack(o: { deviceId?: { exact?: string } } = {}) {
    this.restarts.push(o);
    this.device = o.deviceId?.exact;
  }
}

const speaker: VoiceView = {
  identity: "p1",
  canPublish: true,
  hearers: [],
  hearing: [],
  canPublishVideo: false,
  viewers: [],
  seeing: [],
};
const listener: VoiceView = {
  ...speaker,
  identity: "listener:1",
  canPublish: false,
};
const DAY = { public: { phase: { time: "day", number: 1 } }, me: null };

/** navigator.mediaDevices, with devices to plug in and out. */
function fakeMedia(
  devices: { deviceId: string; kind: string; label: string }[],
) {
  const target = new EventTarget();
  const md = {
    devices,
    enumerateDevices: async () => md.devices,
    addEventListener: (t: string, l: () => void) =>
      target.addEventListener(t, l),
    removeEventListener: (t: string, l: () => void) =>
      target.removeEventListener(t, l),
    change(next: typeof devices) {
      md.devices = next;
      target.dispatchEvent(new Event("devicechange"));
    },
  };
  return md;
}

function setup({
  voice = speaker,
  media = fakeMedia([]),
}: { voice?: VoiceView; media?: ReturnType<typeof fakeMedia> } = {}) {
  const view = shallowRef({ ...DAY, voice });
  const createMicrophone = vi.fn(
    async (_p: unknown, device: string | undefined) => {
      log.push(`mic ${device ?? "default"}`);
      const mic = new FakeMic(device);
      mics.push(mic);
      return mic;
    },
  );
  const voiceApi = createVoice(
    { view } as unknown as GameClient,
    {
      state: shallowRef({
        mode: "remote",
        connected: true,
        voice: true,
        sessionId: "abc",
      }),
      voiceToken: async () => ({
        ok: true,
        url: "ws://lk",
        token: "jwt",
        identity: voice.identity,
      }),
    } as unknown as Session,
    {
      createRoom: () => new FakeRoom(),
      createMicrophone,
      audioContainer: () => document.createElement("div"),
    },
    { happened: () => true, next: () => () => {} },
    undefined,
    media as unknown as MediaDevicesLike,
  );
  stops.push(voiceApi.stop);
  return { voice: voiceApi, view, createMicrophone, media };
}

const flush = async () => {
  for (let i = 0; i < 5; i++) {
    await nextTick();
    await new Promise((r) => setTimeout(r));
  }
};

let stops: (() => void)[] = [];
beforeEach(() => {
  localStorage.clear();
  log = [];
  mics = [];
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(async () => {
  for (const stop of stops) stop();
  stops = [];
  await useVoice().setDevice("audioinput", null);
  await useVoice().setDevice("videoinput", null);
  vi.restoreAllMocks();
});

describe("the setup before voice first starts (#308)", () => {
  it("holds voice for a speaker who hasn't done it: no microphone is asked for", async () => {
    const t = setup();
    await flush();
    expect(t.voice.setupNeeded.value).toBe(true);
    expect(t.createMicrophone).not.toHaveBeenCalled();
    expect(t.voice.state.value.status).toBe("off");
    expect(t.voice.waiting.value).toBe(false);
  });

  it("'Join muted' publishes the microphone muted, and is remembered", async () => {
    const t = setup();
    await flush();
    await t.voice.finishSetup("muted");
    await flush();
    expect(t.voice.setupNeeded.value).toBe(false);
    expect(log).toEqual(["mic default", "publish muted"]);
    expect(t.voice.state.value).toMatchObject({ status: "on", muted: true });

    // next time (a reload, the next game): straight in
    t.voice.stop();
    log = [];
    const again = setup();
    await flush();
    expect(again.voice.setupNeeded.value).toBe(false);
    expect(log).toEqual(["mic default", "publish open"]);
  });

  it("'Join with mic on' publishes it open; 'Skip' joins muted", async () => {
    const on = setup();
    await flush();
    await on.voice.finishSetup("on");
    await flush();
    expect(log).toContain("publish open");
    on.voice.stop();

    localStorage.clear();
    log = [];
    const skip = setup();
    await flush();
    await skip.voice.finishSetup("skip");
    await flush();
    expect(log).toEqual(["mic default", "publish muted"]);
  });

  it("joins with the devices chosen in the setup", async () => {
    const media = fakeMedia([
      { deviceId: "usb", kind: "audioinput", label: "USB Mic" },
    ]);
    const t = setup({ media });
    await flush();
    await t.voice.setDevice("audioinput", { id: "usb", label: "USB Mic" });
    await t.voice.finishSetup("muted");
    await flush();
    expect(log[0]).toBe("mic usb");
  });

  it("never holds up a spectator, who has no microphone", async () => {
    const t = setup({ voice: listener });
    await flush();
    expect(t.voice.setupNeeded.value).toBe(false);
    expect(t.voice.state.value.status).toBe("on");
  });

  it("join() (the rejoin button) asks for the setup, not the microphone", async () => {
    const t = setup();
    await flush();
    await t.voice.join();
    await flush();
    expect(t.voice.setupNeeded.value).toBe(true);
    expect(t.createMicrophone).not.toHaveBeenCalled();
    // once done in this page it isn't asked again, storage or not
    await t.voice.finishSetup("muted");
    await flush();
    t.voice.leave();
    localStorage.clear();
    await t.voice.join();
    await flush();
    expect(t.voice.setupNeeded.value).toBe(false);
    expect(t.createMicrophone).toHaveBeenCalledTimes(2);
  });

  it("shows again when the microphone chosen there is gone", async () => {
    writeSetupDone(true);
    const media = fakeMedia([
      { deviceId: "builtin", kind: "audioinput", label: "Built-in" },
    ]);
    await useVoice().setDevice("audioinput", { id: "usb", label: "USB Mic" });
    const t = setup({ media });
    await flush();
    expect(t.voice.setupNeeded.value).toBe(true);
    expect(t.createMicrophone).not.toHaveBeenCalled();
  });

  it("falls back to the default when the microphone is unplugged, and back again", async () => {
    writeSetupDone(true);
    const usb = { deviceId: "usb", kind: "audioinput", label: "USB Mic" };
    const builtin = {
      deviceId: "builtin",
      kind: "audioinput",
      label: "Built-in",
    };
    const media = fakeMedia([builtin, usb]);
    await useVoice().setDevice("audioinput", { id: "usb", label: "USB Mic" });
    const t = setup({ media });
    await flush();
    expect(log).toEqual(["mic usb", "publish open"]);
    const mic = mics[0];

    media.change([builtin]);
    await flush();
    expect(mic.restarts.at(-1)).not.toHaveProperty("deviceId");
    // the choice is kept for when it comes back
    expect(t.voice.devices.value.audioinput).toEqual({
      id: "usb",
      label: "USB Mic",
    });
    media.change([builtin, usb]);
    await flush();
    expect(mic.restarts.at(-1)?.deviceId).toEqual({ exact: "usb" });
    // the same microphone throughout: nothing republished
    expect(log.filter((l) => l.startsWith("publish"))).toHaveLength(1);
  });
});
