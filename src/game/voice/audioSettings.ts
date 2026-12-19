/**
 * How the microphone is processed before others hear it (#304, #305):
 * the browser's echo cancellation, noise suppression and automatic gain,
 * and our own input gain. Saved per browser (localStorage), not per tab.
 *
 * No Pinia here: the voice client, `useVoice()` and the mic setup screen
 * (#308) all use it.
 */

export interface MicProcessing {
  /** The browser's echo cancellation (on unless you use headphones). */
  echoCancellation: boolean;
  /** The browser's noise suppression. */
  noiseSuppression: boolean;
  /** The browser's automatic gain control. */
  autoGainControl: boolean;
  /** Our gain on the microphone, percent: 100 leaves it as it is. */
  inputGain: number;
  /**
   * Our own noise suppression (#304): RNNoise in an AudioWorklet, loaded
   * only when on. While it runs, the browser's is off (`browserSwitches`).
   */
  enhancedNoiseSuppression: boolean;
}

/** The browser's own processing: the three getUserMedia switches. */
export type BrowserProcessing = Pick<
  MicProcessing,
  "echoCancellation" | "noiseSuppression" | "autoGainControl"
>;

export const PROCESSING_KEYS = [
  "echoCancellation",
  "noiseSuppression",
  "autoGainControl",
] as const satisfies readonly (keyof BrowserProcessing)[];

export type ProcessingKey = (typeof PROCESSING_KEYS)[number];

/**
 * What the browser says it applied (`MediaStreamTrack.getSettings()`).
 * `undefined`: it doesn't say (Safari often doesn't).
 */
export type AppliedProcessing = Partial<BrowserProcessing>;

export const DEFAULT_MIC_PROCESSING: Readonly<MicProcessing> = Object.freeze({
  echoCancellation: true,
  noiseSuppression: true,
  autoGainControl: true,
  inputGain: 100,
  enhancedNoiseSuppression: false,
});

/** The input gain slider: 0 to 200 % (#305). */
export const INPUT_GAIN = { min: 0, max: 200, step: 10 } as const;

/**
 * Where voice preferences are kept: one JSON object, so the microphone
 * choice (#308) and push to talk (#303) can join it. Fields this module
 * doesn't know are kept when it saves.
 */
export const VOICE_PREFS_KEY = "townsquare.voicePrefs";

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function readPrefs(): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(
      storage()?.getItem(VOICE_PREFS_KEY) ?? "null",
    );
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {};
  } catch {
    return {};
  }
}

/** A gain in percent, rounded to a step and kept in range. */
export function clampGain(value: number): number {
  if (!Number.isFinite(value)) return DEFAULT_MIC_PROCESSING.inputGain;
  const stepped = Math.round(value / INPUT_GAIN.step) * INPUT_GAIN.step;
  return Math.min(INPUT_GAIN.max, Math.max(INPUT_GAIN.min, stepped));
}

/** Any value into valid settings: a field that isn't valid is the default. */
export function normalise(value: unknown): MicProcessing {
  const v = (value && typeof value === "object" ? value : {}) as Record<
    string,
    unknown
  >;
  const out = { ...DEFAULT_MIC_PROCESSING };
  for (const key of PROCESSING_KEYS) {
    if (typeof v[key] === "boolean") out[key] = v[key];
  }
  if (typeof v.inputGain === "number") out.inputGain = clampGain(v.inputGain);
  if (typeof v.enhancedNoiseSuppression === "boolean") {
    out.enhancedNoiseSuppression = v.enhancedNoiseSuppression;
  }
  return out;
}

/** The saved settings, or the defaults. Never throws. */
export function readMicProcessing(): MicProcessing {
  return normalise(readPrefs());
}

/**
 * Save the settings, keeping other voice preferences; a setting at its
 * default isn't stored. Never throws.
 */
export function writeMicProcessing(p: MicProcessing): void {
  const prefs = readPrefs();
  const next = normalise(p);
  for (const key of [
    ...PROCESSING_KEYS,
    "inputGain",
    "enhancedNoiseSuppression",
  ] as const) {
    if (next[key] === DEFAULT_MIC_PROCESSING[key]) delete prefs[key];
    else prefs[key] = next[key];
  }
  writePrefs(prefs);
}

/** Store the voice preferences (none: the key goes). Never throws. */
export function writePrefs(prefs: Record<string, unknown>): void {
  try {
    if (Object.keys(prefs).length) {
      storage()?.setItem(VOICE_PREFS_KEY, JSON.stringify(prefs));
    } else {
      storage()?.removeItem(VOICE_PREFS_KEY);
    }
  } catch {
    // a full or blocked storage only loses the preference
  }
}

/** The browser switches of `p`, nothing else. */
export function browserProcessing(p: BrowserProcessing): BrowserProcessing {
  return {
    echoCancellation: p.echoCancellation,
    noiseSuppression: p.noiseSuppression,
    autoGainControl: p.autoGainControl,
  };
}

/**
 * The browser switches to ask for, given what they want (#304). While our
 * enhanced noise suppression runs, the browser's own is off: two
 * suppressors in a row eat quiet speech and add warble, and RNNoise would
 * only see what the browser's left. If ours couldn't start
 * (`enhancedFailed`), the browser's stays as they set it.
 */
export function browserSwitches(
  p: MicProcessing,
  enhancedFailed = false,
): BrowserProcessing {
  const enhanced = p.enhancedNoiseSuppression && !enhancedFailed;
  return {
    ...browserProcessing(p),
    noiseSuppression: p.noiseSuppression && !enhanced,
  };
}

/**
 * Our enhanced noise suppression can run here: AudioWorklet and
 * WebAssembly. (It may still fail to load, e.g. under a stricter CSP.)
 */
export function enhancedNoiseSuppressionSupported(): boolean {
  return (
    typeof AudioWorkletNode !== "undefined" &&
    typeof WebAssembly !== "undefined"
  );
}

/**
 * getUserMedia audio constraints for `p`. Plain booleans (ideal), never
 * `exact`, which Safari can refuse with OverconstrainedError.
 * `voiceIsolation` follows noise suppression: where a browser supports it,
 * it takes over from `noiseSuppression`, so turning that off must turn it
 * off too. On, it is what LiveKit's createLocalAudioTrack asks for anyway
 * (its audio defaults), and saying so keeps a live change the same as a
 * new microphone (applyConstraints resets what it isn't given).
 */
export function toConstraints(
  p: BrowserProcessing,
): BrowserProcessing & { voiceIsolation: boolean } {
  return { ...browserProcessing(p), voiceIsolation: p.noiseSuppression };
}

/** What `settings` (getSettings()) says about the three switches. */
export function appliedFrom(
  settings: Partial<Record<ProcessingKey, unknown>>,
): AppliedProcessing {
  const out: AppliedProcessing = {};
  for (const key of PROCESSING_KEYS) {
    if (typeof settings[key] === "boolean") out[key] = settings[key];
  }
  return out;
}

/** The switches the browser reports differently from what was asked. */
export function unmet(
  wanted: BrowserProcessing,
  applied: AppliedProcessing,
): ProcessingKey[] {
  return PROCESSING_KEYS.filter(
    (key) => applied[key] !== undefined && applied[key] !== wanted[key],
  );
}

/**
 * Which switches this browser lets us set (getSupportedConstraints). A
 * browser that can't say is assumed to support them all.
 */
export function supportedProcessing(): Record<ProcessingKey, boolean> {
  let supported: Partial<Record<ProcessingKey, boolean>> | null;
  try {
    supported =
      (typeof navigator !== "undefined" &&
        navigator.mediaDevices?.getSupportedConstraints?.()) ||
      null;
  } catch {
    supported = null;
  }
  const out = {} as Record<ProcessingKey, boolean>;
  for (const key of PROCESSING_KEYS) out[key] = !supported || !!supported[key];
  return out;
}

/** Push to talk (#303), as saved (off unless saved on). Never throws. */
export function readPushToTalk(): boolean {
  return readPrefs().pushToTalk === true;
}

/**
 * Save push to talk, keeping the other voice preferences; off isn't
 * stored. Never throws.
 */
export function writePushToTalk(on: boolean): void {
  const prefs = readPrefs();
  if (on) prefs.pushToTalk = true;
  else delete prefs.pushToTalk;
  writePrefs(prefs);
}
