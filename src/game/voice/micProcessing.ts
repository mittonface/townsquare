/**
 * Changing a live LiveKit microphone's processing (#304, #305) without
 * leaving the room or republishing: the track, its sid and so our
 * subscription permissions stay the same.
 *
 * Browsers don't reliably honour `applyConstraints` for these switches
 * (Chromium long ignored noiseSuppression and autoGainControl there), so
 * we read back `getSettings()`, and if a switch the browser reports didn't
 * change we restart the track: a new getUserMedia with the full set of
 * constraints, which LiveKit swaps in with replaceTrack (a short gap in the
 * audio). A switch the browser doesn't report is left as unknown.
 */
import {
  appliedFrom,
  browserProcessing,
  clampGain,
  toConstraints,
  unmet,
  type AppliedProcessing,
  type BrowserProcessing,
} from "./audioSettings.ts";
import { GainProcessor } from "./gainProcessor.ts";

/** The parts of livekit-client's LocalAudioTrack used here. */
export interface LiveKitMicLike {
  /**
   * The captured track's settings: not `mediaStreamTrack.getSettings()`,
   * which with a processor on (our gain) is the processed track's.
   */
  getSourceTrackSettings(): MediaTrackSettings;
  readonly constraints: MediaTrackConstraints;
  applyConstraints(constraints: object): Promise<void>;
  restartTrack(options?: object): Promise<void>;
  setProcessor(processor: GainProcessor): Promise<void>;
  stopProcessor(): Promise<void>;
  getProcessor(): unknown;
}

/** What a microphone offers the voice client to change its processing. */
export interface MicProcessingControls {
  /**
   * Apply the browser switches, restarting the track if the browser didn't;
   * resolves with what the browser says it applied.
   */
  setProcessing(p: BrowserProcessing): Promise<AppliedProcessing>;
  /** What the browser says it applies now. */
  appliedProcessing(): AppliedProcessing;
  /**
   * Our input gain, percent (#305). Needs the track published (LiveKit
   * gives processors the room's AudioContext); 100 takes the processor off,
   * so the usual path has no Web Audio step.
   */
  setInputGain(percent: number): Promise<void>;
}

/**
 * Give a LiveKit microphone track `MicProcessingControls`. The track itself
 * is returned (it is what gets published), with the methods added.
 */
export function withProcessing<T extends LiveKitMicLike>(
  track: T,
  createGain: (percent: number) => GainProcessor = (p) => new GainProcessor(p),
): T & MicProcessingControls {
  const read = (): AppliedProcessing => {
    try {
      return appliedFrom(track.getSourceTrackSettings());
    } catch {
      return {};
    }
  };
  let gain: GainProcessor | null = null;

  const controls: MicProcessingControls = {
    appliedProcessing: read,

    async setProcessing(p) {
      const wanted = browserProcessing(p);
      let restart: boolean;
      try {
        await track.applyConstraints(toConstraints(wanted));
        restart = unmet(wanted, read()).length > 0;
      } catch (e) {
        // OverconstrainedError, NotSupportedError…: start the track afresh
        console.info("Couldn't change the microphone's processing", e);
        restart = true;
      }
      if (restart) {
        // restartTrack replaces the constraints: keep the same device,
        // or it would fall back to the default one
        let deviceId: unknown;
        try {
          deviceId = track.getSourceTrackSettings().deviceId;
        } catch {
          deviceId = undefined;
        }
        deviceId ||= track.constraints?.deviceId;
        await track.restartTrack({
          ...toConstraints(wanted),
          ...(deviceId ? { deviceId } : {}),
        });
      }
      const applied = read();
      console.info("Microphone processing", { wanted, applied, restart });
      return applied;
    },

    async setInputGain(percent) {
      const value = clampGain(percent);
      if (value === 100) {
        if (gain) {
          gain = null;
          await track.stopProcessor();
        }
        return;
      }
      if (gain && track.getProcessor() === gain) {
        gain.setGain(value);
        return;
      }
      const next = createGain(value);
      await track.setProcessor(next);
      gain = next;
    },
  };
  return Object.assign(track, controls);
}
