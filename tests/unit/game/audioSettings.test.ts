// The microphone's processing settings (#304, #305,
// src/game/voice/audioSettings.ts): saved in localStorage, never throwing,
// and turned into getUserMedia constraints.
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_MIC_PROCESSING,
  VOICE_PREFS_KEY,
  appliedFrom,
  clampGain,
  readMicProcessing,
  readPushToTalk,
  supportedProcessing,
  toConstraints,
  unmet,
  browserSwitches,
  enhancedNoiseSuppressionSupported,
  writeMicProcessing,
  writePushToTalk,
} from "@/game/voice/audioSettings";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const off = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
  inputGain: 150,
  enhancedNoiseSuppression: true,
};

describe("saving", () => {
  it("defaults to everything on and no gain", () => {
    expect(readMicProcessing()).toEqual({
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      inputGain: 100,
      enhancedNoiseSuppression: false,
    });
  });

  it("round-trips, and stores nothing for the defaults", () => {
    writeMicProcessing(off);
    expect(readMicProcessing()).toEqual(off);
    writeMicProcessing({ ...DEFAULT_MIC_PROCESSING });
    expect(localStorage.getItem(VOICE_PREFS_KEY)).toBeNull();
  });

  it("stores only what differs, keeping other voice preferences", () => {
    localStorage.setItem(VOICE_PREFS_KEY, JSON.stringify({ deviceId: "usb" }));
    writeMicProcessing({ ...DEFAULT_MIC_PROCESSING, noiseSuppression: false });
    expect(JSON.parse(localStorage.getItem(VOICE_PREFS_KEY)!)).toEqual({
      deviceId: "usb",
      noiseSuppression: false,
    });
  });

  it("falls back to the defaults for junk, field by field", () => {
    for (const junk of ["{", "null", "[1]", '"x"', "42"]) {
      localStorage.setItem(VOICE_PREFS_KEY, junk);
      expect(readMicProcessing()).toEqual(DEFAULT_MIC_PROCESSING);
    }
    localStorage.setItem(
      VOICE_PREFS_KEY,
      JSON.stringify({
        echoCancellation: "no",
        noiseSuppression: false,
        inputGain: "loud",
        enhancedNoiseSuppression: 1,
      }),
    );
    expect(readMicProcessing()).toEqual({
      ...DEFAULT_MIC_PROCESSING,
      noiseSuppression: false,
    });
  });

  it("clamps the gain to 0-200 in steps of 10", () => {
    expect(clampGain(-5)).toBe(0);
    expect(clampGain(999)).toBe(200);
    expect(clampGain(134)).toBe(130);
    expect(clampGain(NaN)).toBe(100);
    localStorage.setItem(VOICE_PREFS_KEY, JSON.stringify({ inputGain: 1000 }));
    expect(readMicProcessing().inputGain).toBe(200);
  });

  it("never throws when storage does", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    expect(readMicProcessing()).toEqual(DEFAULT_MIC_PROCESSING);
    expect(() => writeMicProcessing(off)).not.toThrow();
  });
});

describe("constraints", () => {
  it("are plain booleans, never exact; voice isolation follows noise suppression", () => {
    expect(toConstraints(DEFAULT_MIC_PROCESSING)).toEqual({
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      voiceIsolation: true,
    });
    expect(toConstraints(off)).toEqual({
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
      voiceIsolation: false,
    });
  });

  it("turn the browser's noise suppression off while ours runs (#304), and back on if ours failed", () => {
    const enhanced = {
      ...DEFAULT_MIC_PROCESSING,
      enhancedNoiseSuppression: true,
    };
    expect(browserSwitches(enhanced)).toEqual({
      echoCancellation: true,
      noiseSuppression: false,
      autoGainControl: true,
    });
    expect(browserSwitches(enhanced, true).noiseSuppression).toBe(true);
    // their own choice stands without ours, or when ours failed
    expect(browserSwitches(DEFAULT_MIC_PROCESSING).noiseSuppression).toBe(true);
    expect(
      browserSwitches({ ...enhanced, noiseSuppression: false }, true)
        .noiseSuppression,
    ).toBe(false);
    expect(toConstraints(browserSwitches(enhanced)).voiceIsolation).toBe(false);
  });

  it("know whether enhanced noise suppression can run (AudioWorklet and WebAssembly)", () => {
    vi.stubGlobal("AudioWorkletNode", class {});
    expect(enhancedNoiseSuppressionSupported()).toBe(true);
    vi.stubGlobal("AudioWorkletNode", undefined);
    expect(enhancedNoiseSuppressionSupported()).toBe(false);
  });

  it("read back only what the browser reports, and compare only that", () => {
    const applied = appliedFrom({
      echoCancellation: true,
      noiseSuppression: "maybe",
    } as never);
    expect(applied).toEqual({ echoCancellation: true });
    expect(unmet(off, applied)).toEqual(["echoCancellation"]);
    expect(unmet(DEFAULT_MIC_PROCESSING, applied)).toEqual([]);
  });

  it("knows which switches the browser supports, assuming all when it can't say", () => {
    expect(supportedProcessing()).toEqual({
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    });
    vi.stubGlobal("navigator", {
      mediaDevices: {
        getSupportedConstraints: () => ({ echoCancellation: true }),
      },
    });
    expect(supportedProcessing()).toEqual({
      echoCancellation: true,
      noiseSuppression: false,
      autoGainControl: false,
    });
  });
});

describe("push to talk (#303)", () => {
  afterEach(() => localStorage.clear());

  it("is off unless saved on, and stores nothing when off", () => {
    localStorage.clear();
    expect(readPushToTalk()).toBe(false);
    writePushToTalk(true);
    expect(readPushToTalk()).toBe(true);
    expect(JSON.parse(localStorage.getItem(VOICE_PREFS_KEY)!)).toEqual({
      pushToTalk: true,
    });
    writePushToTalk(false);
    expect(localStorage.getItem(VOICE_PREFS_KEY)).toBeNull();
  });

  it("shares the voice preferences with the processing, each keeping the other's", () => {
    localStorage.setItem(
      VOICE_PREFS_KEY,
      JSON.stringify({ micDevice: "abc", noiseSuppression: false }),
    );
    writePushToTalk(true);
    writeMicProcessing({ ...DEFAULT_MIC_PROCESSING, echoCancellation: false });
    expect(JSON.parse(localStorage.getItem(VOICE_PREFS_KEY)!)).toEqual({
      micDevice: "abc",
      echoCancellation: false,
      pushToTalk: true,
    });
    writePushToTalk(false);
    expect(JSON.parse(localStorage.getItem(VOICE_PREFS_KEY)!)).toEqual({
      micDevice: "abc",
      echoCancellation: false,
    });
  });

  it("reads junk as off, and never throws", () => {
    for (const junk of ["{", "[]", "null", '{"pushToTalk":"yes"}']) {
      localStorage.setItem(VOICE_PREFS_KEY, junk);
      expect(readPushToTalk()).toBe(false);
    }
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("full");
    });
    expect(readPushToTalk()).toBe(false);
    expect(() => writePushToTalk(true)).not.toThrow();
  });
});
