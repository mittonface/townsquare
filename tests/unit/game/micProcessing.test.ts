// Changing a live LiveKit microphone's processing (#304, #305,
// src/game/voice/micProcessing.ts) against a fake LocalAudioTrack:
// applyConstraints, the read-back, the restartTrack fallback, and our own
// steps (gain, enhanced noise suppression) as one processor chain.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  withProcessing,
  type LiveKitMicLike,
} from "@/game/voice/micProcessing";
import { MicChain, type Denoiser } from "@/game/voice/micChain";
import { DEFAULT_MIC_PROCESSING } from "@/game/voice/audioSettings";

type Settings = Record<string, unknown>;

/**
 * A LocalAudioTrack whose browser honours applyConstraints only for the
 * switches in `honours`, and reports only those in `reports`.
 */
class FakeTrack implements LiveKitMicLike {
  settings: Settings = {
    deviceId: "usb-mic",
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  };
  honours = new Set([
    "echoCancellation",
    "noiseSuppression",
    "autoGainControl",
  ]);
  reports = new Set([
    "echoCancellation",
    "noiseSuppression",
    "autoGainControl",
  ]);
  applyError: Error | null = null;
  constraints: MediaTrackConstraints = { deviceId: { ideal: "default" } };
  calls: [string, ...unknown[]][] = [];
  processor: unknown = undefined;
  processorError: Error | null = null;
  getSourceTrackSettings() {
    return Object.fromEntries(
      Object.entries(this.settings).filter(
        ([key]) => key === "deviceId" || this.reports.has(key),
      ),
    ) as MediaTrackSettings;
  }
  /** With a processor on, the processed track's: says nothing of these. */
  get mediaStreamTrack() {
    return { getSettings: () => (this.processor ? {} : this.settings) };
  }
  async applyConstraints(c: Settings) {
    this.calls.push(["apply", c]);
    if (this.applyError) throw this.applyError;
    for (const [key, value] of Object.entries(c)) {
      if (this.honours.has(key)) this.settings[key] = value;
    }
  }
  async restartTrack(options: Settings) {
    this.calls.push(["restart", options]);
    // a new getUserMedia: everything as asked
    this.settings = { ...this.settings, ...options };
  }
  async setProcessor(p: MicChain) {
    if (this.processorError) throw this.processorError;
    this.calls.push(["setProcessor", p.percent, p.denoising]);
    this.processor = p;
  }
  async stopProcessor() {
    this.calls.push(["stopProcessor", null]);
    this.processor = undefined;
  }
  getProcessor() {
    return this.processor;
  }
}

const off = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
};

let track: FakeTrack;
beforeEach(() => {
  track = new FakeTrack();
  vi.spyOn(console, "info").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("setProcessing", () => {
  it("returns the same track, so what's published keeps its sid", () => {
    expect(withProcessing(track)).toBe(track);
  });

  it("applies the constraints live, without a restart when the browser honours them", async () => {
    const mic = withProcessing(track);
    const applied = await mic.setProcessing(off);
    expect(track.calls).toEqual([["apply", { ...off, voiceIsolation: false }]]);
    expect(applied).toEqual(off);
  });

  it("restarts with the full constraints, on the same device, when the browser ignored them", async () => {
    track.honours = new Set(["echoCancellation"]);
    const mic = withProcessing(track);
    const applied = await mic.setProcessing(off);
    expect(track.calls[1]).toEqual([
      "restart",
      { ...off, voiceIsolation: false, deviceId: "usb-mic" },
    ]);
    expect(applied).toEqual(off);
  });

  it("reads the captured track, not our gain's output, with a gain on", async () => {
    track.honours = new Set();
    const mic = withProcessing(track);
    await mic.setEffects({ inputGain: 150, denoise: false });
    const applied = await mic.setProcessing(off);
    expect(track.calls.map(([what]) => what)).toEqual([
      "setProcessor",
      "apply",
      "restart",
    ]);
    expect(applied).toEqual(off);
  });

  it("restarts when applyConstraints throws", async () => {
    track.applyError = new Error("OverconstrainedError");
    const mic = withProcessing(track);
    await mic.setProcessing(off);
    expect(track.calls.map(([what]) => what)).toEqual(["apply", "restart"]);
  });

  it("falls back to the track's own device id when the browser doesn't report one", async () => {
    track.honours = new Set();
    delete track.settings.deviceId;
    const mic = withProcessing(track);
    await mic.setProcessing(off);
    expect(track.calls[1][1]).toMatchObject({
      deviceId: { ideal: "default" },
    });
  });

  it("treats a switch the browser doesn't report as unknown: no restart", async () => {
    track.honours = new Set(["echoCancellation"]);
    track.reports = new Set(["echoCancellation"]); // Safari-like
    const mic = withProcessing(track);
    const applied = await mic.setProcessing(off);
    expect(track.calls.map(([what]) => what)).toEqual(["apply"]);
    expect(applied).toEqual({ echoCancellation: false });
    expect(mic.appliedProcessing()).toEqual({ echoCancellation: false });
  });

  it("turning noise suppression back on turns voice isolation back on", async () => {
    const mic = withProcessing(track);
    await mic.setProcessing(DEFAULT_MIC_PROCESSING);
    expect(track.calls[0][1]).toEqual({
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      voiceIsolation: true,
    });
  });
});

class FakeNode {
  connected: unknown[] = [];
  connect(to: unknown) {
    this.connected.push(to);
    return to;
  }
  disconnect = vi.fn();
}

/** RNNoise, as loaded: records what it's asked. */
function fakeDenoiser(): Denoiser & { prepared: unknown[] } {
  const prepared: unknown[] = [];
  return {
    prepared,
    async prepare(context) {
      prepared.push(context);
    },
    createNode: () =>
      Object.assign(new FakeNode(), { destroy: vi.fn() }) as never,
  };
}

describe("setEffects", () => {
  const no = { inputGain: 100, denoise: false };

  it("adds no processor at gain 100 without enhanced noise suppression, and loads nothing", async () => {
    const loadDenoiser = vi.fn(async () => fakeDenoiser());
    const result = await withProcessing(track, { loadDenoiser }).setEffects(no);
    expect(track.calls).toEqual([]);
    expect(loadDenoiser).not.toHaveBeenCalled();
    expect(result).toEqual({ denoising: false, failed: false });
  });

  it("puts a gain on, changes it in place, and takes it off at 100 %", async () => {
    const created: MicChain[] = [];
    const mic = withProcessing(track, {
      createChain: (options) => {
        const p = new MicChain(options);
        vi.spyOn(p, "setGain");
        created.push(p);
        return p;
      },
    });
    await mic.setEffects({ inputGain: 150, denoise: false });
    await mic.setEffects({ inputGain: 80, denoise: false });
    expect(created).toHaveLength(1);
    expect(created[0].setGain).toHaveBeenCalledWith(80);
    await mic.setEffects(no);
    expect(track.calls).toEqual([
      ["setProcessor", 150, false],
      ["stopProcessor", null],
    ]);
  });

  it("puts a new one on if LiveKit dropped ours", async () => {
    const mic = withProcessing(track);
    await mic.setEffects({ inputGain: 150, denoise: false });
    track.processor = undefined; // destroyed with a stopped track
    await mic.setEffects({ inputGain: 120, denoise: false });
    expect(track.calls).toEqual([
      ["setProcessor", 150, false],
      ["setProcessor", 120, false],
    ]);
  });

  it("loads RNNoise only when asked, and runs it with the gain as one processor", async () => {
    const denoiser = fakeDenoiser();
    const loadDenoiser = vi.fn(async () => denoiser);
    const mic = withProcessing(track, { loadDenoiser });
    await mic.setEffects({ inputGain: 150, denoise: false });
    expect(loadDenoiser).not.toHaveBeenCalled();
    const result = await mic.setEffects({ inputGain: 150, denoise: true });
    expect(result).toEqual({ denoising: true, failed: false });
    expect(loadDenoiser).toHaveBeenCalledTimes(1);
    // one chain swapped for the other: LiveKit's one processor per track
    expect(track.calls).toEqual([
      ["setProcessor", 150, false],
      ["setProcessor", 150, true],
    ]);
    expect((track.processor as MicChain).denoiser).toBe(denoiser);
    // a gain change keeps the same chain
    await mic.setEffects({ inputGain: 100, denoise: true });
    expect(track.calls).toHaveLength(2);
    // off again: no processor at all
    await mic.setEffects(no);
    expect(track.calls.at(-1)).toEqual(["stopProcessor", null]);
  });

  it("puts RNNoise on alone, at gain 100", async () => {
    const mic = withProcessing(track, {
      loadDenoiser: async () => fakeDenoiser(),
    });
    await mic.setEffects({ inputGain: 100, denoise: true });
    expect(track.calls).toEqual([["setProcessor", 100, true]]);
  });

  it("says it failed, and keeps the gain alone, when RNNoise won't load (e.g. the CSP)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const mic = withProcessing(track, {
      loadDenoiser: async () => {
        throw new Error("CompileError: wasm-unsafe-eval");
      },
    });
    expect(await mic.setEffects({ inputGain: 150, denoise: true })).toEqual({
      denoising: false,
      failed: true,
    });
    expect(track.calls).toEqual([["setProcessor", 150, false]]);
  });

  it("says it failed, and keeps the gain alone, when RNNoise won't start (the worklet)", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const mic = withProcessing(track, {
      loadDenoiser: async () => fakeDenoiser(),
      createChain: (options) => {
        track.processorError = options.denoiser
          ? new Error("addModule failed")
          : null;
        return new MicChain(options);
      },
    });
    expect(await mic.setEffects({ inputGain: 150, denoise: true })).toEqual({
      denoising: false,
      failed: true,
    });
    expect(track.calls).toEqual([["setProcessor", 150, false]]);
  });
});

describe("MicChain", () => {
  const outTrack = { stop: vi.fn() };
  let gainParam: { value: number; setTargetAtTime: ReturnType<typeof vi.fn> };
  const fakeContext = (sampleRate = 48000) =>
    ({
      sampleRate,
      currentTime: 5,
      resume: vi.fn(async () => {}),
      close: vi.fn(async () => {}),
      createMediaStreamSource: vi.fn(() => new FakeNode()),
      createGain: vi.fn(() =>
        Object.assign(new FakeNode(), { gain: gainParam }),
      ),
      createMediaStreamDestination: vi.fn(() =>
        Object.assign(new FakeNode(), {
          stream: { getAudioTracks: () => [outTrack] },
        }),
      ),
    }) as unknown as AudioContext;

  beforeEach(() => {
    gainParam = { value: 1, setTargetAtTime: vi.fn() };
    vi.stubGlobal(
      "MediaStream",
      class {
        tracks: unknown[];
        constructor(tracks: unknown[]) {
          this.tracks = tracks;
        }
      },
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it("runs the track through a gain node in the room's context", async () => {
    const context = fakeContext();
    const p = new MicChain({ gain: 150 });
    await p.init({ track: {} as MediaStreamTrack, audioContext: context });
    expect(gainParam.value).toBe(1.5);
    expect(p.processedTrack).toBe(outTrack);
    expect(p.denoising).toBe(false);
    p.setGain(50);
    expect(gainParam.setTargetAtTime).toHaveBeenCalledWith(0.5, 5, 0.02);
    await p.restart({ track: {} as MediaStreamTrack, audioContext: context });
    expect(outTrack.stop).toHaveBeenCalled();
    expect(gainParam.value).toBe(0.5);
    await p.destroy();
    expect(p.processedTrack).toBeUndefined();
  });

  it("puts RNNoise between the source and the gain, in the room's 48 kHz context", async () => {
    const context = fakeContext(48000);
    const denoiser = fakeDenoiser();
    const own = vi.fn();
    const p = new MicChain({ gain: 100, denoiser }, own);
    await p.init({ track: {} as MediaStreamTrack, audioContext: context });
    expect(own).not.toHaveBeenCalled();
    expect(denoiser.prepared).toEqual([context]);
    const source = vi.mocked(context.createMediaStreamSource).mock.results[0]
      .value as FakeNode;
    const rnnoise = source.connected[0] as FakeNode & { destroy: () => void };
    const gain = vi.mocked(context.createGain).mock.results[0].value;
    expect(rnnoise.connected).toEqual([gain]);
    await p.destroy();
    expect(rnnoise.destroy).toHaveBeenCalled();
  });

  it("runs RNNoise in a 48 kHz context of its own when the room's isn't (Safari at 44.1 kHz)", async () => {
    const room = fakeContext(44100);
    const ours = fakeContext(48000);
    const release = vi.fn();
    const newContext = vi.fn(() => ({ context: ours, release }));
    const denoiser = fakeDenoiser();
    const p = new MicChain({ gain: 100, denoiser }, newContext);
    await p.init({ track: {} as MediaStreamTrack, audioContext: room });
    expect(newContext).toHaveBeenCalledWith({ sampleRate: 48000 });
    expect(p.context).toBe(ours);
    expect(ours.resume).toHaveBeenCalled();
    expect(denoiser.prepared).toEqual([ours]);
    expect(room.createMediaStreamSource).not.toHaveBeenCalled();
    await p.destroy();
    expect(release).toHaveBeenCalled();
    expect(ours.close).toHaveBeenCalled();
  });

  it("keeps the room's context for the gain alone, whatever its rate", async () => {
    const room = fakeContext(44100);
    const newContext = vi.fn();
    const p = new MicChain({ gain: 150 }, newContext);
    await p.init({ track: {} as MediaStreamTrack, audioContext: room });
    expect(newContext).not.toHaveBeenCalled();
    expect(p.context).toBe(room);
  });

  it("cleans up and fails when the worklet won't load", async () => {
    const room = fakeContext(44100);
    const ours = fakeContext(48000);
    const newContext = () => ({ context: ours, release: vi.fn() });
    const denoiser = fakeDenoiser();
    denoiser.prepare = async () => {
      throw new Error("addModule");
    };
    const p = new MicChain({ gain: 100, denoiser }, newContext);
    await expect(
      p.init({ track: {} as MediaStreamTrack, audioContext: room }),
    ).rejects.toThrow("addModule");
    expect(ours.close).toHaveBeenCalled();
    expect(p.context).toBeNull();
  });

  it("needs an audio context", async () => {
    await expect(
      new MicChain({ gain: 150 }).init({ track: {} as MediaStreamTrack }),
    ).rejects.toThrow();
  });
});
