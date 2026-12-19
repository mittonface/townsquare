// The devices chosen in the private setup (#308, src/game/voice/devices.ts):
// saved with the other voice preferences, found again by id or label, a
// device that's gone falling back to the system default, and the
// getUserMedia options for a device.
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  listDevices,
  micCapture,
  readSavedDevices,
  readSetupDone,
  resolveDevice,
  savedDeviceMissing,
  watchDevices,
  writeSavedDevices,
  writeSetupDone,
  type MediaDevicesLike,
} from "@/game/voice/devices";
import {
  VOICE_PREFS_KEY,
  readMicProcessing,
  writePushToTalk,
  DEFAULT_MIC_PROCESSING,
} from "@/game/voice/audioSettings";

const prefs = () => JSON.parse(localStorage.getItem(VOICE_PREFS_KEY) ?? "null");

beforeEach(() => localStorage.clear());

describe("saved devices", () => {
  it("round-trips, kept beside the other voice preferences", () => {
    localStorage.setItem(
      VOICE_PREFS_KEY,
      JSON.stringify({ noiseSuppression: false, someday: 1 }),
    );
    writePushToTalk(true);
    writeSavedDevices({
      audioinput: { id: "mic-1", label: "USB Mic" },
      videoinput: { id: "cam-1", label: "FaceTime HD" },
    });
    writeSetupDone(true);
    expect(prefs()).toEqual({
      noiseSuppression: false,
      someday: 1,
      pushToTalk: true,
      devices: {
        audioinput: { id: "mic-1", label: "USB Mic" },
        videoinput: { id: "cam-1", label: "FaceTime HD" },
      },
      setupDone: true,
    });
    expect(readSavedDevices()).toEqual({
      audioinput: { id: "mic-1", label: "USB Mic" },
      videoinput: { id: "cam-1", label: "FaceTime HD" },
    });
    expect(readSetupDone()).toBe(true);
    // the processing still reads as saved
    expect(readMicProcessing()).toEqual({
      ...DEFAULT_MIC_PROCESSING,
      noiseSuppression: false,
    });
    // all defaults again: the key goes once nothing else is in it
    writeSavedDevices({});
    expect(prefs().devices).toBeUndefined();
  });

  it("reads anything broken as the defaults", () => {
    localStorage.setItem(VOICE_PREFS_KEY, "{not json");
    expect(readSavedDevices()).toEqual({});
    expect(readSetupDone()).toBe(false);
    localStorage.setItem(
      VOICE_PREFS_KEY,
      JSON.stringify({
        devices: { audioinput: { id: 3 }, videoinput: "x", audiooutput: {} },
        setupDone: "yes",
      }),
    );
    expect(readSavedDevices()).toEqual({});
    expect(readSetupDone()).toBe(false);
  });

  it("never throws when storage is blocked", () => {
    const get = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    const set = vi
      .spyOn(Storage.prototype, "setItem")
      .mockImplementation(() => {
        throw new Error("blocked");
      });
    expect(readSavedDevices()).toEqual({});
    expect(() =>
      writeSavedDevices({ audioinput: { id: "a", label: "A" } }),
    ).not.toThrow();
    expect(() => writeSetupDone(true)).not.toThrow();
    get.mockRestore();
    set.mockRestore();
  });
});

describe("finding a saved device", () => {
  const listed = [
    { id: "mic-1", label: "USB Mic" },
    { id: "mic-2", label: "AirPods" },
  ];

  it("by id, then by label (Safari changes ids), else the default", () => {
    expect(resolveDevice(undefined, listed)).toEqual({
      id: undefined,
      matched: "default",
    });
    expect(resolveDevice({ id: "mic-2", label: "AirPods" }, listed)).toEqual({
      id: "mic-2",
      matched: "id",
    });
    expect(resolveDevice({ id: "old-id", label: "AirPods" }, listed)).toEqual({
      id: "mic-2",
      matched: "label",
    });
    expect(resolveDevice({ id: "gone", label: "Yeti" }, listed)).toEqual({
      id: undefined,
      matched: "default",
    });
  });

  it("tries the saved id while the browser won't list devices yet", () => {
    expect(resolveDevice({ id: "mic-2", label: "AirPods" }, [])).toEqual({
      id: "mic-2",
      matched: "unknown",
    });
  });

  it("asks for the setup again when a chosen microphone or camera is gone", () => {
    const lists = { audioinput: listed, videoinput: [], audiooutput: [] };
    expect(savedDeviceMissing({}, lists)).toBe(false);
    expect(
      savedDeviceMissing({ audioinput: { id: "mic-1", label: "" } }, lists),
    ).toBe(false);
    expect(
      savedDeviceMissing({ audioinput: { id: "gone", label: "Yeti" } }, lists),
    ).toBe(true);
    // a camera list we can't read yet isn't "gone"
    expect(
      savedDeviceMissing({ videoinput: { id: "cam", label: "Cam" } }, lists),
    ).toBe(false);
    // speakers never bring the setup back
    expect(
      savedDeviceMissing(
        { audiooutput: { id: "gone", label: "Speakers" } },
        { ...lists, audiooutput: [{ id: "x", label: "Other" }] },
      ),
    ).toBe(false);
  });
});

describe("listing devices", () => {
  const md = (devices: { deviceId: string; kind: string; label: string }[]) =>
    ({ enumerateDevices: async () => devices }) as MediaDevicesLike;

  it("groups by kind, without hidden entries or Chrome's stand-ins", async () => {
    const lists = await listDevices(
      md([
        { deviceId: "default", kind: "audioinput", label: "Default - USB Mic" },
        { deviceId: "communications", kind: "audioinput", label: "Comms" },
        { deviceId: "mic-1", kind: "audioinput", label: "USB Mic" },
        { deviceId: "", kind: "audioinput", label: "" },
        { deviceId: "cam-1", kind: "videoinput", label: "" },
        { deviceId: "out-1", kind: "audiooutput", label: "Headphones" },
      ]),
    );
    expect(lists).toEqual({
      audioinput: [{ id: "mic-1", label: "USB Mic" }],
      videoinput: [{ id: "cam-1", label: "Camera 1" }],
      audiooutput: [{ id: "out-1", label: "Headphones" }],
    });
  });

  it("is empty without media devices, or when listing fails", async () => {
    expect((await listDevices(null)).audioinput).toEqual([]);
    const failing = {
      enumerateDevices: async () => {
        throw new Error("no");
      },
    } as MediaDevicesLike;
    expect((await listDevices(failing)).videoinput).toEqual([]);
  });

  it("watches for devices plugged in and out", () => {
    const target = new EventTarget();
    const fn = vi.fn();
    const stop = watchDevices(fn, target as unknown as MediaDevicesLike);
    target.dispatchEvent(new Event("devicechange"));
    stop();
    target.dispatchEvent(new Event("devicechange"));
    expect(fn).toHaveBeenCalledTimes(1);
  });
});

describe("capture options", () => {
  const p = {
    echoCancellation: true,
    noiseSuppression: false,
    autoGainControl: true,
  };

  it("asks for the device as ideal when acquiring, exact when switching", () => {
    expect(micCapture(p, "mic-1")).toEqual({
      echoCancellation: true,
      noiseSuppression: false,
      autoGainControl: true,
      voiceIsolation: false,
      deviceId: { ideal: "mic-1" },
    });
    expect(micCapture(p, "mic-1", true).deviceId).toEqual({ exact: "mic-1" });
    expect(micCapture(p, undefined)).not.toHaveProperty("deviceId");
  });
});
