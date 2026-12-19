/**
 * Which microphone, camera and speakers voice uses (#308): the choice saved
 * in this browser, the devices it has now, and the getUserMedia options for
 * a chosen device.
 *
 * The choice is kept in the voice preferences (`townsquare.voicePrefs`,
 * audioSettings.ts) as `devices`: per kind, the device's id and label. The
 * label lets us find the device again when the browser changes its ids
 * (Safari does when site data is cleared). A device that isn't there any
 * more falls back to the system default, and the choice is kept for when
 * it comes back. No livekit-client here.
 */
import { shallowReadonly, shallowRef, type Ref } from "vue";
import {
  readPrefs,
  toConstraints,
  writePrefs,
  type BrowserProcessing,
} from "./audioSettings.ts";

export const DEVICE_KINDS = [
  "audioinput",
  "videoinput",
  "audiooutput",
] as const;
export type DeviceKind = (typeof DEVICE_KINDS)[number];
/** The kinds we capture from: a microphone and a camera. */
export type InputKind = Exclude<DeviceKind, "audiooutput">;

/** A device as saved: its id, and its label to find it again by. */
export interface SavedDevice {
  id: string;
  label: string;
}

/** The saved choice per kind; a missing kind is the system default. */
export type SavedDevices = Partial<Record<DeviceKind, SavedDevice>>;

/** A device the browser lists now. */
export interface DeviceInfo {
  id: string;
  label: string;
}

export type DeviceLists = Readonly<Record<DeviceKind, readonly DeviceInfo[]>>;

export const NO_DEVICES: DeviceLists = Object.freeze({
  audioinput: [],
  videoinput: [],
  audiooutput: [],
});

/**
 * Chrome's stand-ins for "whatever the system uses": our own "System
 * default" (no device id) covers them.
 */
const PSEUDO_IDS = new Set(["default", "communications"]);

// ------------------------------------------------------------ saving

const validDevice = (value: unknown): SavedDevice | null => {
  if (!value || typeof value !== "object") return null;
  const { id, label } = value as Record<string, unknown>;
  if (typeof id !== "string" || !id) return null;
  return { id, label: typeof label === "string" ? label : "" };
};

/** The saved devices. Never throws; anything invalid is the default. */
export function readSavedDevices(): SavedDevices {
  const saved = readPrefs().devices;
  const out: SavedDevices = {};
  if (!saved || typeof saved !== "object") return out;
  for (const kind of DEVICE_KINDS) {
    const device = validDevice((saved as Record<string, unknown>)[kind]);
    if (device) out[kind] = device;
  }
  return out;
}

/** Save the devices, keeping the other voice preferences. Never throws. */
export function writeSavedDevices(devices: SavedDevices): void {
  const prefs = readPrefs();
  const out: SavedDevices = {};
  for (const kind of DEVICE_KINDS) {
    const device = validDevice(devices[kind]);
    if (device) out[kind] = device;
  }
  if (Object.keys(out).length) prefs.devices = out;
  else delete prefs.devices;
  writePrefs(prefs);
}

/** The private setup (#308) was done in this browser. Never throws. */
export function readSetupDone(): boolean {
  return readPrefs().setupDone === true;
}

/** Save that the setup was done (or forget it). Never throws. */
export function writeSetupDone(done: boolean): void {
  const prefs = readPrefs();
  if (done) prefs.setupDone = true;
  else delete prefs.setupDone;
  writePrefs(prefs);
}

// ----------------------------------------------------------- devices

/** The parts of navigator.mediaDevices used here and in the setup. */
export interface MediaDevicesLike {
  enumerateDevices(): Promise<
    { deviceId: string; kind: string; label: string }[]
  >;
  getUserMedia?(constraints: MediaStreamConstraints): Promise<MediaStream>;
  addEventListener?(type: "devicechange", listener: () => void): void;
  removeEventListener?(type: "devicechange", listener: () => void): void;
}

/** The browser's media devices, if it has any (not in tests, nor on http). */
export function browserMediaDevices(): MediaDevicesLike | null {
  try {
    return typeof navigator !== "undefined" && navigator.mediaDevices
      ? (navigator.mediaDevices as unknown as MediaDevicesLike)
      : null;
  } catch {
    return null;
  }
}

const NAMES: Record<DeviceKind, string> = {
  audioinput: "Microphone",
  videoinput: "Camera",
  audiooutput: "Speakers",
};

/**
 * The devices the browser lists now, by kind. Before the person has allowed
 * the microphone or camera, browsers hide ids and labels (Safari lists
 * entries with an empty id): those are left out, so an empty list means
 * "not known yet" as much as "none".
 */
export async function listDevices(
  md: MediaDevicesLike | null = browserMediaDevices(),
): Promise<DeviceLists> {
  if (!md) return NO_DEVICES;
  let all: Awaited<ReturnType<MediaDevicesLike["enumerateDevices"]>>;
  try {
    all = await md.enumerateDevices();
  } catch {
    return NO_DEVICES;
  }
  const out: Record<DeviceKind, DeviceInfo[]> = {
    audioinput: [],
    videoinput: [],
    audiooutput: [],
  };
  for (const d of all) {
    if (!(DEVICE_KINDS as readonly string[]).includes(d.kind)) continue;
    if (!d.deviceId || PSEUDO_IDS.has(d.deviceId)) continue;
    const list = out[d.kind as DeviceKind];
    if (list.some((x) => x.id === d.deviceId)) continue;
    list.push({
      id: d.deviceId,
      label: d.label || `${NAMES[d.kind as DeviceKind]} ${list.length + 1}`,
    });
  }
  return out;
}

/** Call `fn` whenever devices are plugged in or out; returns a stop. */
export function watchDevices(
  fn: () => void,
  md: MediaDevicesLike | null = browserMediaDevices(),
): () => void {
  if (!md?.addEventListener) return () => {};
  md.addEventListener("devicechange", fn);
  return () => md.removeEventListener?.("devicechange", fn);
}

export interface Resolved {
  /** The device id to use; undefined: the system default. */
  id: string | undefined;
  /**
   * How it was found: by its id, by its label (the browser changed its id),
   * "default" (none saved, or the saved one isn't there), or "unknown" (the
   * browser won't list devices yet: try the saved id, which falls back to
   * the default by itself).
   */
  matched: "id" | "label" | "default" | "unknown";
}

/** The device to use for a saved choice, among those listed now. */
export function resolveDevice(
  saved: SavedDevice | undefined,
  list: readonly DeviceInfo[],
): Resolved {
  if (!saved) return { id: undefined, matched: "default" };
  if (!list.length) return { id: saved.id, matched: "unknown" };
  if (list.some((d) => d.id === saved.id)) {
    return { id: saved.id, matched: "id" };
  }
  const byLabel = saved.label && list.find((d) => d.label === saved.label);
  if (byLabel) return { id: byLabel.id, matched: "label" };
  return { id: undefined, matched: "default" };
}

/**
 * The setup should show again: a microphone or camera was chosen there and
 * the browser, which lists its devices, doesn't have it any more.
 */
export function savedDeviceMissing(
  saved: SavedDevices,
  lists: DeviceLists,
): boolean {
  return (["audioinput", "videoinput"] as const).some(
    (kind) =>
      !!saved[kind] &&
      lists[kind].length > 0 &&
      resolveDevice(saved[kind], lists[kind]).matched === "default",
  );
}

// ----------------------------------------------- getUserMedia options

/**
 * A device id constraint: `exact` when switching on purpose (a device that
 * can't be had is an error, and the old one stays), `ideal` when acquiring
 * (a device unplugged meanwhile falls back to the default rather than
 * failing). None: the system default.
 */
export function deviceConstraint(
  deviceId: string | undefined,
  exact = false,
): { deviceId?: { exact: string } | { ideal: string } } {
  if (!deviceId) return {};
  return { deviceId: exact ? { exact: deviceId } : { ideal: deviceId } };
}

/**
 * The microphone's full getUserMedia options: the processing (#304, #305)
 * and the device. A restart replaces every constraint, so it always gets
 * all of them.
 */
export function micCapture(
  processing: BrowserProcessing,
  deviceId: string | undefined,
  exact = false,
): ReturnType<typeof toConstraints> & ReturnType<typeof deviceConstraint> {
  return { ...toConstraints(processing), ...deviceConstraint(deviceId, exact) };
}

// ----------------------------------------------------------- browsers

/**
 * The browser can choose where web audio plays (AudioContext.setSinkId:
 * Chromium). Voice plays through one AudioContext (#306), so that is what
 * the speakers picker needs; elsewhere it is hidden. Safari has an
 * element's setSinkId but it doesn't route WebRTC audio (LiveKit's note).
 */
export function supportsSpeakerChoice(): boolean {
  try {
    if (typeof window === "undefined" || !window.AudioContext) return false;
    if (!("setSinkId" in window.AudioContext.prototype)) return false;
    const ua = navigator.userAgent;
    const safari = /Safari\//.test(ua) && !/Chrom(e|ium)\//.test(ua);
    return !safari;
  } catch {
    return false;
  }
}

/**
 * iOS (and iPadOS, which says it is a Mac): a second capture of the camera
 * or microphone stops the first one.
 */
export function isIOS(): boolean {
  if (typeof navigator === "undefined") return false;
  const ua = navigator.userAgent ?? "";
  return (
    /iPad|iPhone|iPod/.test(ua) ||
    (/Macintosh/.test(ua) && (navigator.maxTouchPoints ?? 0) > 1)
  );
}

// ------------------------------------------------- the devices listed now

const lists = shallowRef<DeviceLists>(NO_DEVICES);
let watchers = 0;
let unwatch: (() => void) | null = null;

/** List the devices again (after a permission is granted, or a change). */
export async function refreshDevices(
  md: MediaDevicesLike | null = browserMediaDevices(),
): Promise<DeviceLists> {
  const next = await listDevices(md);
  lists.value = next;
  return next;
}

/**
 * The devices listed now, kept up to date while anyone uses them (the
 * Chat tab, the setup). Call the returned stop when done.
 */
export function useDeviceLists(
  md: MediaDevicesLike | null = browserMediaDevices(),
): { lists: Readonly<Ref<DeviceLists>>; stop(): void } {
  if (watchers++ === 0) {
    unwatch = watchDevices(() => void refreshDevices(md), md);
  }
  void refreshDevices(md);
  let stopped = false;
  return {
    lists: shallowReadonly(lists),
    stop() {
      if (stopped) return;
      stopped = true;
      if (--watchers === 0) {
        unwatch?.();
        unwatch = null;
      }
    },
  };
}
