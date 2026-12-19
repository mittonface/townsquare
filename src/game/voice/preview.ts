/**
 * The setup's private preview (#308): a microphone level meter, an optional
 * "hear yourself" loopback, a camera preview and a speaker test, all local
 * to this page. Nothing here is ever published: this module never imports
 * livekit-client nor touches a room, so other players can neither see nor
 * hear any of it, whether or not you are in voice.
 *
 * Where the live microphone or camera already runs on the device being
 * previewed, the preview takes a clone of its track rather than capture the
 * device again: on iOS a second capture stops the first (it would silently
 * cut the live microphone), some webcams allow one capture at a time, and
 * there is no second prompt. A clone is enabled even while the live track
 * is muted, and its constraints don't touch the original.
 */
import { readonly, ref, shallowRef, type Ref } from "vue";
import { micCapture } from "./devices.ts";
import type { BrowserProcessing } from "./audioSettings.ts";

/** Why a preview couldn't start. */
export type PreviewError = "denied" | "not_found" | "in_use" | "failed";

/** getUserMedia's error, as the setup words it. */
export function previewError(e: unknown): PreviewError {
  const name = (e as { name?: string } | null)?.name ?? "";
  if (name === "NotAllowedError" || name === "SecurityError") return "denied";
  if (name === "NotFoundError" || name === "OverconstrainedError") {
    return "not_found";
  }
  if (name === "NotReadableError" || name === "AbortError") return "in_use";
  return "failed";
}

type AudioContextWithSink = AudioContext & {
  setSinkId?(id: string): Promise<void>;
};
type AudioWithSink = HTMLAudioElement & {
  setSinkId?(id: string): Promise<void>;
};

export interface PreviewDeps {
  getUserMedia(constraints: MediaStreamConstraints): Promise<MediaStream>;
  /** A new AudioContext (null: no web audio, so no meter or loopback). */
  createAudioContext(): AudioContextWithSink | null;
  /** A MediaStream of these tracks. */
  stream(tracks: MediaStreamTrack[]): MediaStream;
  /** An <audio> element playing `url` (the speaker test). */
  audio(url: string): AudioWithSink;
  frame(fn: () => void): number;
  cancelFrame(id: number): void;
}

export const browserPreviewDeps = (): PreviewDeps => ({
  getUserMedia: (c) => navigator.mediaDevices.getUserMedia(c),
  createAudioContext() {
    try {
      return window.AudioContext ? new window.AudioContext() : null;
    } catch {
      return null;
    }
  },
  stream: (tracks) => new MediaStream(tracks),
  audio: (url) => new Audio(url),
  frame: (fn) => requestAnimationFrame(fn),
  cancelFrame: (id) => cancelAnimationFrame(id),
});

/** How long the loopback lags, so you notice yourself and it doesn't ring. */
export const LOOPBACK_DELAY_S = 0.3;
/** The meter updates about 20 times a second. */
const METER_MS = 50;

export interface MicSource {
  deviceId: string | undefined;
  processing: BrowserProcessing;
  /**
   * The live microphone to clone, when it is on this device (or always on
   * iOS); null captures the device afresh.
   */
  live: MediaStreamTrack | null;
}

export interface CameraSource {
  deviceId: string | undefined;
  /** The live camera to clone, when it is on this device. */
  live: MediaStreamTrack | null;
}

export interface Preview {
  /** The microphone's level, 0..1. */
  readonly level: Readonly<Ref<number>>;
  readonly micOn: Readonly<Ref<boolean>>;
  readonly micError: Readonly<Ref<PreviewError | null>>;
  /** The camera track to show (local only), or null. */
  readonly camera: Readonly<Ref<MediaStreamTrack | null>>;
  readonly cameraError: Readonly<Ref<PreviewError | null>>;
  /** Preview a microphone (stopping the one before). */
  startMic(source: MicSource): Promise<boolean>;
  stopMic(): void;
  /** Preview a camera (stopping the one before). */
  startCamera(source: CameraSource): Promise<boolean>;
  stopCamera(): void;
  /** Hear yourself (use headphones), a moment late. */
  setLoopback(on: boolean): void;
  readonly loopback: Readonly<Ref<boolean>>;
  /** Where the loopback and the test sound play (where supported). */
  setOutput(deviceId: string | undefined): void;
  /** Play `url` once through the chosen output. */
  playTestSound(url: string): Promise<void>;
  /** Resume the audio, from a click (browsers start it suspended). */
  resume(): void;
  /** Stop every track this preview made or cloned, and its audio. */
  stop(): void;
}

export function createPreview(
  deps: PreviewDeps = browserPreviewDeps(),
): Preview {
  const level = ref(0);
  const micOn = ref(false);
  const micError = ref<PreviewError | null>(null);
  const camera = shallowRef<MediaStreamTrack | null>(null);
  const cameraError = ref<PreviewError | null>(null);
  const loopback = ref(false);
  let output: string | undefined;

  let context: AudioContextWithSink | null = null;
  let micTrack: MediaStreamTrack | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let analyser: AnalyserNode | null = null;
  let delay: DelayNode | null = null;
  let frame: number | null = null;
  let lastMeter = 0;
  /** Bumped by every start and stop: a capture that lands late is dropped. */
  let micRun = 0;
  let cameraRun = 0;
  const sounds = new Set<HTMLAudioElement>();

  const audio = () => {
    if (!context || context.state === "closed") {
      context = deps.createAudioContext();
      if (context && output !== undefined) void sink(context, output);
    }
    return context;
  };

  const sink = async (
    target: { setSinkId?(id: string): Promise<void> },
    id: string | undefined,
  ) => {
    if (!target.setSinkId) return;
    try {
      await target.setSinkId(id ?? "");
    } catch (e) {
      console.info("Couldn't choose the speakers", e);
    }
  };

  const meter = () => {
    frame = null;
    if (!analyser) return;
    const now = Date.now();
    if (now - lastMeter >= METER_MS) {
      lastMeter = now;
      const samples = new Float32Array(analyser.fftSize);
      analyser.getFloatTimeDomainData(samples);
      let sum = 0;
      for (const s of samples) sum += s * s;
      const rms = Math.sqrt(sum / samples.length);
      // -60 dB (silence) to 0 dB (full scale), as 0..1
      const db = rms > 0 ? 20 * Math.log10(rms) : -100;
      level.value = Math.min(1, Math.max(0, (db + 60) / 60));
    }
    frame = deps.frame(meter);
  };

  const connectLoopback = () => {
    if (!analyser || !context) return;
    if (loopback.value && !delay) {
      delay = context.createDelay(1);
      delay.delayTime.value = LOOPBACK_DELAY_S;
      analyser.connect(delay);
      delay.connect(context.destination);
    } else if (!loopback.value && delay) {
      delay.disconnect();
      try {
        analyser.disconnect(delay);
      } catch {
        // already apart
      }
      delay = null;
    }
  };

  const stopMic = () => {
    micRun++;
    if (frame !== null) deps.cancelFrame(frame);
    frame = null;
    delay?.disconnect();
    delay = null;
    analyser?.disconnect();
    analyser = null;
    source?.disconnect();
    source = null;
    micTrack?.stop();
    micTrack = null;
    micOn.value = false;
    level.value = 0;
  };

  const stopCamera = () => {
    cameraRun++;
    camera.value?.stop();
    camera.value = null;
  };

  return {
    level: readonly(level),
    micOn: readonly(micOn),
    micError: readonly(micError),
    camera,
    cameraError: readonly(cameraError),
    loopback: readonly(loopback),

    async startMic({ deviceId, processing, live }) {
      stopMic();
      const run = micRun;
      micError.value = null;
      let track: MediaStreamTrack | null;
      try {
        if (live && live.readyState === "live") {
          track = live.clone();
        } else {
          const stream = await deps.getUserMedia({
            audio: micCapture(processing, deviceId, true),
          });
          track = stream.getAudioTracks()[0] ?? null;
        }
      } catch (e) {
        if (run === micRun) micError.value = previewError(e);
        return false;
      }
      if (!track) {
        if (run === micRun) micError.value = "not_found";
        return false;
      }
      if (run !== micRun) {
        track.stop();
        return false;
      }
      // a clone of a muted live microphone: on here, for the meter only
      track.enabled = true;
      micTrack = track;
      micOn.value = true;
      const ctx = audio();
      if (ctx) {
        source = ctx.createMediaStreamSource(deps.stream([track]));
        analyser = ctx.createAnalyser();
        analyser.fftSize = 512;
        source.connect(analyser);
        connectLoopback();
        frame = deps.frame(meter);
      }
      return true;
    },
    stopMic,

    async startCamera({ deviceId, live }) {
      stopCamera();
      const run = cameraRun;
      cameraError.value = null;
      let track: MediaStreamTrack | null;
      try {
        if (live && live.readyState === "live") {
          track = live.clone();
        } else {
          const stream = await deps.getUserMedia({
            video: deviceId
              ? { deviceId: { exact: deviceId } }
              : { facingMode: "user" },
          });
          track = stream.getVideoTracks()[0] ?? null;
        }
      } catch (e) {
        if (run === cameraRun) cameraError.value = previewError(e);
        return false;
      }
      if (!track) {
        if (run === cameraRun) cameraError.value = "not_found";
        return false;
      }
      if (run !== cameraRun) {
        track.stop();
        return false;
      }
      track.enabled = true;
      camera.value = track;
      return true;
    },
    stopCamera,

    setLoopback(on) {
      loopback.value = on;
      connectLoopback();
    },

    setOutput(deviceId) {
      output = deviceId;
      if (context) void sink(context, deviceId);
    },

    async playTestSound(url) {
      const element = deps.audio(url);
      sounds.add(element);
      const done = () => sounds.delete(element);
      element.addEventListener?.("ended", done);
      await sink(element, output);
      try {
        await element.play();
      } catch (e) {
        done();
        console.info("Couldn't play the test sound", e);
      }
    },

    resume() {
      const ctx = context;
      if (ctx && ctx.state === "suspended") void ctx.resume().catch(() => {});
    },

    stop() {
      stopMic();
      stopCamera();
      loopback.value = false;
      for (const element of sounds) element.pause();
      sounds.clear();
      const ctx = context;
      context = null;
      if (ctx && ctx.state !== "closed") void ctx.close().catch(() => {});
    },
  };
}
