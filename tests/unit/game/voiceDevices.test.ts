// Choosing the microphone, camera and speakers (#308) in the voice client
// (src/game/voice/voiceClient.ts setDevice) against a fake LiveKit room: a
// live track is captured again from the new device under the same sender
// (no publish, no unpublish, the same sid in the permissions), its mute and
// push to talk stay as they were, every later capture uses the device, and
// a device that can't be had leaves the one before.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VoiceView } from "../../../engine/index.ts";
import {
  EVENTS,
  VoiceClient,
  type CameraLike,
  type MicrophoneLike,
  type RoomLike,
  type TrackPermission,
} from "@/game/voice/voiceClient";
import { DEFAULT_MIC_PROCESSING } from "@/game/voice/audioSettings";

type Log = string[];
let log: Log;
let rooms: FakeRoom[];
let mics: FakeMic[];
let cameras: FakeCamera[];
/** Device ids restartTrack can't have (OverconstrainedError). */
let unavailable: Set<string>;

class FakeRoom implements RoomLike {
  readonly remoteParticipants = new Map();
  readonly listeners = new Map<string, ((...args: unknown[]) => void)[]>();
  published: MicrophoneLike[] = [];
  permissions: TrackPermission[][] = [];
  outputs: string[] = [];
  readonly localParticipant = {
    setTrackSubscriptionPermissions: (_: boolean, list: TrackPermission[]) => {
      this.permissions.push(list);
    },
    publishTrack: async (track: MicrophoneLike, o: { source?: string }) => {
      this.published.push(track);
      log.push(`publish ${o.source} ${track.isMuted ? "muted" : "open"}`);
      return { trackSid: `TR_${o.source}` };
    },
    unpublishTrack: async () => {
      log.push("unpublish");
    },
  };
  async connect() {}
  async disconnect() {}
  async startAudio() {}
  async switchActiveDevice(kind: string, id: string) {
    log.push(`switch ${kind} ${id}`);
    this.outputs.push(id);
    return true;
  }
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
  /** The sids `identity` may take now. */
  allowedFor(identity: string) {
    return this.permissions
      .at(-1)
      ?.find((p) => p.participantIdentity === identity)?.allowedTrackSids;
  }
}

/** A LiveKit track: restartTrack keeps the mute, as LiveKit's does. */
class FakeMic implements MicrophoneLike {
  isMuted = false;
  stopped = false;
  device: string | undefined;
  restarts: object[] = [];
  /** A restart that waits for this. */
  gate: Promise<void> | null = null;
  constructor(device: string | undefined) {
    this.device = device;
  }
  async mute() {
    log.push("mute");
    this.isMuted = true;
  }
  async unmute() {
    log.push("unmute");
    this.isMuted = false;
  }
  stop() {
    this.stopped = true;
  }
  async restartTrack(options: { deviceId?: { exact?: string } } = {}) {
    this.restarts.push(options);
    log.push("restart");
    if (this.gate) await this.gate;
    const exact = options.deviceId?.exact;
    if (exact && unavailable.has(exact)) {
      throw Object.assign(new Error("no such device"), {
        name: "OverconstrainedError",
      });
    }
    const id = options.deviceId as { exact?: string; ideal?: string };
    this.device = id?.exact ?? id?.ideal;
  }
}

class FakeCamera extends FakeMic implements CameraLike {
  attach() {
    return document.createElement("video");
  }
  detach() {
    return [];
  }
}

const player = (over: Partial<VoiceView> = {}): VoiceView => ({
  identity: "p1",
  canPublish: true,
  hearers: ["p2"],
  hearing: ["p2"],
  canPublishVideo: true,
  viewers: ["p2"],
  seeing: ["p2"],
  ...over,
});

function setup(initial: VoiceView = player()) {
  const created: { kind: string; device: string | undefined }[] = [];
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
    createMicrophone: async (_processing, device) => {
      created.push({ kind: "mic", device });
      const mic = new FakeMic(device);
      mics.push(mic);
      return mic;
    },
    createCamera: async (device) => {
      created.push({ kind: "camera", device });
      const camera = new FakeCamera(device);
      cameras.push(camera);
      return camera;
    },
    cameraCapture: (device) =>
      device
        ? { resolution: "540p", deviceId: { exact: device } }
        : { resolution: "540p", facingMode: "user" },
    retryDelayMs: () => 1000,
  });
  client.update(initial);
  return { client, created };
}

const room = () => rooms[rooms.length - 1];
const mic = () => mics[mics.length - 1];
const camera = () => cameras[cameras.length - 1];
const flush = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve();
};

beforeEach(() => {
  log = [];
  rooms = [];
  mics = [];
  cameras = [];
  unavailable = new Set();
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("choosing devices (#308)", () => {
  it("captures the microphone from the chosen device, on join and every rejoin", async () => {
    vi.useFakeTimers();
    const { client, created } = setup();
    await client.setDevice("audioinput", "usb-mic");
    await client.join();
    expect(created).toEqual([{ kind: "mic", device: "usb-mic" }]);
    // LiveKit gave up: a rejoin asks for a new microphone, on the same device
    room().emit(EVENTS.Disconnected, 0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(created.at(-1)).toEqual({ kind: "mic", device: "usb-mic" });
    expect(mics).toHaveLength(2);
  });

  it("switches a live microphone in place: no new publication, the same sid", async () => {
    const { client } = setup();
    await client.join();
    expect(room().allowedFor("p2")).toContain("TR_microphone");
    const permissionsBefore = room().permissions.length;
    log.length = 0;

    expect(await client.setDevice("audioinput", "usb-mic")).toBe(true);
    expect(mic().device).toBe("usb-mic");
    expect(mics).toHaveLength(1);
    expect(room().published).toHaveLength(1);
    expect(log).not.toContain("unpublish");
    expect(log.filter((l) => l.startsWith("publish"))).toEqual([]);
    // nobody's permissions changed: the same track sid
    expect(room().permissions.length).toBe(permissionsBefore);
    expect(room().allowedFor("p2")).toEqual(["TR_microphone"]);
  });

  it("restarts with the full set of constraints: the processing and the device", async () => {
    const { client } = setup();
    await client.setMicProcessing({
      ...DEFAULT_MIC_PROCESSING,
      noiseSuppression: false,
    });
    await client.join();
    await client.setDevice("audioinput", "usb-mic");
    expect(mic().restarts.at(-1)).toEqual({
      echoCancellation: true,
      noiseSuppression: false,
      autoGainControl: true,
      voiceIsolation: false,
      deviceId: { exact: "usb-mic" },
    });
  });

  it("keeps a muted microphone muted", async () => {
    const { client } = setup();
    await client.join();
    await client.setMuted(true);
    log.length = 0;
    await client.setDevice("audioinput", "usb-mic");
    expect(mic().isMuted).toBe(true);
    expect(log).not.toContain("unmute");
    expect(client.state.value.muted).toBe(true);
  });

  it("keeps push to talk: a release during the switch ends muted", async () => {
    const { client } = setup();
    await client.setPushToTalk(true);
    await client.join();
    await client.setTalking(true);
    expect(mic().isMuted).toBe(false);
    let finish!: () => void;
    mic().gate = new Promise((r) => (finish = r));
    const switching = client.setDevice("audioinput", "usb-mic");
    await flush();
    await client.setTalking(false, { immediate: true });
    finish();
    await switching;
    await flush();
    expect(mic().isMuted).toBe(true);
    expect(client.state.value).toMatchObject({ muted: true, talking: false });
  });

  it("a microphone switched while push to talk is idle never opens", async () => {
    const { client } = setup();
    await client.setPushToTalk(true);
    await client.join();
    log.length = 0;
    await client.setDevice("audioinput", "usb-mic");
    expect(mic().isMuted).toBe(true);
    expect(log).not.toContain("unmute");
  });

  it("a device that can't be had leaves the one before, and says so", async () => {
    const { client, created } = setup();
    await client.setDevice("audioinput", "old-mic");
    await client.join();
    unavailable.add("gone-mic");
    expect(await client.setDevice("audioinput", "gone-mic")).toBe(false);
    // the old device was taken up again (LiveKit let go of it first)
    expect(mic().device).toBe("old-mic");
    expect(client.device("audioinput")).toBe("old-mic");
    expect(created).toHaveLength(1);
  });

  it("the system default restarts without a device id", async () => {
    const { client } = setup();
    await client.setDevice("audioinput", "usb-mic");
    await client.join();
    await client.setDevice("audioinput", undefined);
    expect(mic().restarts.at(-1)).not.toHaveProperty("deviceId");
  });

  it("only stores the device before joining: nothing is captured", async () => {
    const { client, created } = setup();
    expect(await client.setDevice("audioinput", "usb-mic")).toBe(true);
    expect(await client.setDevice("videoinput", "cam-2")).toBe(true);
    expect(created).toEqual([]);
    expect(client.device("videoinput")).toBe("cam-2");
  });

  it("switches a live camera in place, and captures later ones from it", async () => {
    const { client, created } = setup();
    await client.setCamera(true);
    await client.join();
    await flush();
    expect(created.at(-1)).toEqual({ kind: "camera", device: undefined });
    log.length = 0;
    expect(await client.setDevice("videoinput", "cam-2")).toBe(true);
    expect(camera().restarts.at(-1)).toEqual({
      resolution: "540p",
      deviceId: { exact: "cam-2" },
    });
    expect(log.filter((l) => /publish/.test(l))).toEqual([]);
    expect(room().allowedFor("p2")).toContain("TR_camera");
    // night: the camera goes; at dawn it comes back on the chosen one
    client.update(player({ canPublishVideo: false, viewers: [], seeing: [] }));
    await flush();
    client.update(player());
    await flush();
    expect(created.at(-1)).toEqual({ kind: "camera", device: "cam-2" });
  });

  it("plays remote voices through the chosen speakers, now and after joining", async () => {
    const { client } = setup();
    await client.setDevice("audiooutput", "headset");
    await client.join();
    await flush();
    expect(room().outputs).toEqual(["headset"]);
    await client.setDevice("audiooutput", undefined);
    expect(room().outputs).toEqual(["headset", "default"]);
  });

  it("speakers the browser can't choose say so", async () => {
    const { client } = setup();
    await client.join();
    room().switchActiveDevice = async () => {
      throw new Error("cannot switch audio output");
    };
    expect(await client.setDevice("audiooutput", "headset")).toBe(false);
    expect(client.device("audiooutput")).toBeUndefined();
  });

  it("hands the live tracks to the setup's preview, never a new capture", async () => {
    const { client } = setup();
    expect(client.liveTrack("audioinput")).toBeNull();
    await client.join();
    const track = { kind: "audio" } as unknown as MediaStreamTrack;
    (
      mic() as unknown as { mediaStreamTrack: MediaStreamTrack }
    ).mediaStreamTrack = track;
    expect(client.liveTrack("audioinput")).toBe(track);
    expect(mics).toHaveLength(1);
  });

  it("pauses the camera for an iOS preview and resumes it, unpublishing nothing", async () => {
    const { client } = setup();
    await client.setCamera(true);
    await client.join();
    await flush();
    log.length = 0;
    await client.setCameraPaused(true);
    expect(camera().isMuted).toBe(true);
    // a camera chosen meanwhile is taken when it resumes
    await client.setDevice("videoinput", "back");
    expect(camera().restarts).toEqual([]);
    await client.setCameraPaused(false);
    expect(camera().isMuted).toBe(false);
    expect(camera().device).toBe("back");
    expect(log.filter((l) => /publish/.test(l))).toEqual([]);
  });
});

describe("joining muted (#308)", () => {
  it("publishes the microphone muted: not one moment open", async () => {
    const { client } = setup();
    await client.join({ muted: true });
    expect(log).toContain("publish microphone muted");
    expect(log).not.toContain("publish microphone open");
    expect(log.indexOf("mute")).toBeLessThan(
      log.indexOf("publish microphone muted"),
    );
    expect(client.state.value.muted).toBe(true);
    // and unmutes when they choose
    await client.setMuted(false);
    expect(mic().isMuted).toBe(false);
  });

  it("stays muted when they undeafen", async () => {
    const { client } = setup();
    await client.setDeafened(true);
    await client.join({ muted: true });
    await client.setDeafened(false);
    expect(mic().isMuted).toBe(true);
  });
});
