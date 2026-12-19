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
  supportedProcessing,
  toConstraints,
  unmet,
  writeMicProcessing,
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
};

describe("saving", () => {
  it("defaults to everything on and no gain", () => {
    expect(readMicProcessing()).toEqual({
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
      inputGain: 100,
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
