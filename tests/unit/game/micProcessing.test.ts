// Changing a live LiveKit microphone's processing (#304, #305,
// src/game/voice/micProcessing.ts) against a fake LocalAudioTrack:
// applyConstraints, the read-back, the restartTrack fallback, and our gain.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  withProcessing,
  type LiveKitMicLike,
} from "@/game/voice/micProcessing";
import { GainProcessor } from "@/game/voice/gainProcessor";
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
  calls: [string, unknown][] = [];
  processor: unknown = undefined;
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
  async setProcessor(p: GainProcessor) {
    this.calls.push(["setProcessor", p.percent]);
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
    await mic.setInputGain(150);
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

describe("setInputGain", () => {
  it("adds no processor at 100 %", async () => {
    await withProcessing(track).setInputGain(100);
    expect(track.calls).toEqual([]);
  });

  it("puts a gain on, changes it in place, and takes it off at 100 %", async () => {
    const created: GainProcessor[] = [];
    const mic = withProcessing(track, (pct) => {
      const p = new GainProcessor(pct);
      vi.spyOn(p, "setGain");
      created.push(p);
      return p;
    });
    await mic.setInputGain(150);
    await mic.setInputGain(80);
    expect(created).toHaveLength(1);
    expect(created[0].setGain).toHaveBeenCalledWith(80);
    await mic.setInputGain(100);
    expect(track.calls).toEqual([
      ["setProcessor", 150],
      ["stopProcessor", null],
    ]);
  });

  it("puts a new one on if LiveKit dropped ours", async () => {
    const mic = withProcessing(track);
    await mic.setInputGain(150);
    track.processor = undefined; // destroyed with a stopped track
    await mic.setInputGain(120);
    expect(track.calls).toEqual([
      ["setProcessor", 150],
      ["setProcessor", 120],
    ]);
  });
});

describe("GainProcessor", () => {
  class FakeNode {
    connected: unknown[] = [];
    connect(to: unknown) {
      this.connected.push(to);
    }
    disconnect = vi.fn();
  }
  const outTrack = { stop: vi.fn() };
  const gainParam = { value: 1, setTargetAtTime: vi.fn() };
  const context = {
    currentTime: 5,
    createMediaStreamSource: vi.fn(() => new FakeNode()),
    createGain: vi.fn(() => Object.assign(new FakeNode(), { gain: gainParam })),
    createMediaStreamDestination: vi.fn(() =>
      Object.assign(new FakeNode(), {
        stream: { getAudioTracks: () => [outTrack] },
      }),
    ),
  } as unknown as AudioContext;

  beforeEach(() => {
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
    const p = new GainProcessor(150);
    await p.init({ track: {} as MediaStreamTrack, audioContext: context });
    expect(gainParam.value).toBe(1.5);
    expect(p.processedTrack).toBe(outTrack);
    p.setGain(50);
    expect(gainParam.setTargetAtTime).toHaveBeenCalledWith(0.5, 5, 0.02);
    await p.restart({ track: {} as MediaStreamTrack, audioContext: context });
    expect(outTrack.stop).toHaveBeenCalled();
    expect(gainParam.value).toBe(0.5);
    await p.destroy();
    expect(p.processedTrack).toBeUndefined();
  });

  it("needs an audio context", async () => {
    await expect(
      new GainProcessor(150).init({ track: {} as MediaStreamTrack }),
    ).rejects.toThrow();
  });
});
