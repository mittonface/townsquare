// The setup's private preview (#308, src/game/voice/preview.ts): local only,
// a clone of the live track instead of a second capture, every track it
// made or cloned stopped when it closes, the level meter and the loopback.
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  LOOPBACK_DELAY_S,
  createPreview,
  previewError,
  type PreviewDeps,
} from "@/game/voice/preview";

class FakeTrack {
  enabled = true;
  readyState: "live" | "ended" = "live";
  stopped = false;
  clones: FakeTrack[] = [];
  readonly kind: "audio" | "video";
  constructor(kind: "audio" | "video") {
    this.kind = kind;
  }
  stop() {
    this.stopped = true;
    this.readyState = "ended";
  }
  clone() {
    const c = new FakeTrack(this.kind);
    c.enabled = this.enabled;
    this.clones.push(c);
    return c;
  }
}

class FakeNode {
  connected: FakeNode[] = [];
  connect(to: FakeNode) {
    this.connected.push(to);
    return to;
  }
  disconnect(to?: FakeNode) {
    this.connected = to ? this.connected.filter((n) => n !== to) : [];
  }
}

class FakeAnalyser extends FakeNode {
  fftSize = 2048;
  amplitude = 0;
  getFloatTimeDomainData(out: Float32Array) {
    out.fill(this.amplitude);
  }
}

class FakeContext {
  state = "running";
  closed = false;
  destination = new FakeNode();
  sinks: string[] = [];
  analysers: FakeAnalyser[] = [];
  delays: (FakeNode & { delayTime: { value: number } })[] = [];
  createMediaStreamSource() {
    return new FakeNode();
  }
  createAnalyser() {
    const a = new FakeAnalyser();
    this.analysers.push(a);
    return a;
  }
  createDelay() {
    const d = Object.assign(new FakeNode(), { delayTime: { value: 0 } });
    this.delays.push(d);
    return d;
  }
  async setSinkId(id: string) {
    this.sinks.push(id);
  }
  async resume() {
    this.state = "running";
  }
  async close() {
    this.closed = true;
    this.state = "closed";
  }
}

let captured: FakeTrack[];
let contexts: FakeContext[];
let frames: (() => void)[];
let gumError: Error | null;
let deps: PreviewDeps;

beforeEach(() => {
  captured = [];
  contexts = [];
  frames = [];
  gumError = null;
  deps = {
    getUserMedia: vi.fn(async (c: MediaStreamConstraints) => {
      if (gumError) throw gumError;
      const track = new FakeTrack(c.audio ? "audio" : "video");
      captured.push(track);
      return {
        getAudioTracks: () => (track.kind === "audio" ? [track] : []),
        getVideoTracks: () => (track.kind === "video" ? [track] : []),
      } as unknown as MediaStream;
    }),
    createAudioContext: () => {
      const c = new FakeContext();
      contexts.push(c);
      return c as unknown as AudioContext;
    },
    stream: () => ({}) as MediaStream,
    audio: () =>
      Object.assign(new EventTarget(), {
        play: vi.fn(async () => {}),
        pause: vi.fn(),
        setSinkId: vi.fn(async () => {}),
      }) as unknown as HTMLAudioElement,
    frame: (fn) => frames.push(fn),
    cancelFrame: () => {},
  };
});

const processing = {
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
};

describe("the private preview (#308)", () => {
  it("captures the chosen microphone, exactly, with the processing", async () => {
    const preview = createPreview(deps);
    expect(
      await preview.startMic({ deviceId: "usb", processing, live: null }),
    ).toBe(true);
    expect(deps.getUserMedia).toHaveBeenCalledWith({
      audio: {
        ...processing,
        voiceIsolation: true,
        deviceId: { exact: "usb" },
      },
    });
    expect(preview.micOn.value).toBe(true);
  });

  it("clones the live microphone instead of capturing it again, even muted", async () => {
    const live = new FakeTrack("audio");
    live.enabled = false; // a muted LiveKit microphone
    const preview = createPreview(deps);
    await preview.startMic({
      deviceId: undefined,
      processing,
      live: live as unknown as MediaStreamTrack,
    });
    expect(deps.getUserMedia).not.toHaveBeenCalled();
    expect(live.clones).toHaveLength(1);
    expect(live.clones[0].enabled).toBe(true);
    // the live track is untouched
    expect(live.enabled).toBe(false);
    preview.stop();
    expect(live.clones[0].stopped).toBe(true);
    expect(live.stopped).toBe(false);
  });

  it("stops every track it made or cloned, and closes its audio", async () => {
    const live = new FakeTrack("video");
    const preview = createPreview(deps);
    await preview.startMic({ deviceId: "usb", processing, live: null });
    await preview.startMic({ deviceId: "other", processing, live: null });
    // the first microphone went when the second came
    expect(captured[0].stopped).toBe(true);
    await preview.startCamera({
      deviceId: undefined,
      live: live as unknown as MediaStreamTrack,
    });
    await preview.startCamera({ deviceId: "back", live: null });
    preview.stop();
    expect(captured.every((t) => t.stopped)).toBe(true);
    expect(live.clones.every((t) => t.stopped)).toBe(true);
    expect(live.stopped).toBe(false);
    expect(contexts.every((c) => c.closed)).toBe(true);
    expect(preview.micOn.value).toBe(false);
    expect(preview.camera.value).toBeNull();
  });

  it("drops a capture that lands after it was stopped", async () => {
    let resolveIt!: () => void;
    const slow = deps.getUserMedia;
    deps.getUserMedia = async (c) => {
      await new Promise<void>((r) => (resolveIt = r));
      return slow(c);
    };
    const preview = createPreview(deps);
    const starting = preview.startMic({
      deviceId: "usb",
      processing,
      live: null,
    });
    preview.stop();
    resolveIt();
    expect(await starting).toBe(false);
    expect(captured[0].stopped).toBe(true);
    expect(preview.micOn.value).toBe(false);
  });

  it("meters the level from its own analyser", async () => {
    const preview = createPreview(deps);
    await preview.startMic({ deviceId: undefined, processing, live: null });
    contexts[0].analysers[0].amplitude = 0.1; // -20 dB
    vi.spyOn(Date, "now").mockReturnValue(1_000_000);
    frames.shift()!();
    expect(preview.level.value).toBeCloseTo(40 / 60, 2);
    vi.restoreAllMocks();
  });

  it("plays you back, late, only when asked, through the chosen output", async () => {
    const preview = createPreview(deps);
    preview.setOutput("headset");
    await preview.startMic({ deviceId: undefined, processing, live: null });
    const ctx = contexts[0];
    expect(ctx.sinks).toEqual(["headset"]);
    expect(ctx.delays).toHaveLength(0);
    preview.setLoopback(true);
    expect(ctx.delays[0].delayTime.value).toBe(LOOPBACK_DELAY_S);
    expect(ctx.delays[0].connected).toContain(ctx.destination);
    preview.setLoopback(false);
    expect(ctx.delays[0].connected).toEqual([]);
    preview.setLoopback(true);
    preview.stop();
    expect(preview.loopback.value).toBe(false);
  });

  it("says why a capture failed", async () => {
    const preview = createPreview(deps);
    gumError = Object.assign(new Error("x"), { name: "NotAllowedError" });
    expect(
      await preview.startMic({ deviceId: undefined, processing, live: null }),
    ).toBe(false);
    expect(preview.micError.value).toBe("denied");
    gumError = Object.assign(new Error("x"), { name: "NotReadableError" });
    await preview.startCamera({ deviceId: "cam", live: null });
    expect(preview.cameraError.value).toBe("in_use");
    expect(previewError({ name: "OverconstrainedError" })).toBe("not_found");
    expect(previewError(new Error("?"))).toBe("failed");
  });

  it("plays the test sound through the chosen output", async () => {
    const preview = createPreview(deps);
    const audio = vi.fn(deps.audio);
    deps.audio = audio;
    preview.setOutput("headset");
    await preview.playTestSound("/ding.mp3");
    const element = audio.mock.results[0].value;
    expect(element.setSinkId).toHaveBeenCalledWith("headset");
    expect(element.play).toHaveBeenCalled();
  });
});
