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
import { MicChain, type Denoiser, type MicChainOptions } from "./micChain.ts";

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
  setProcessor(processor: MicChain): Promise<void>;
  stopProcessor(): Promise<void>;
  getProcessor(): unknown;
}

/** Our own steps on the microphone (#304, #305). */
export interface MicEffects {
  /** Input gain, percent (100: none). */
  inputGain: number;
  /** Enhanced noise suppression (RNNoise). */
  denoise: boolean;
}

/** What `setEffects` did about enhanced noise suppression. */
export interface EffectsResult {
  /** RNNoise is running on the microphone. */
  denoising: boolean;
  /** It was asked for but couldn't load or start here. */
  failed: boolean;
}

let denoiser: Promise<Denoiser> | null = null;

/**
 * RNNoise, loaded on first use and then kept (denoiser.ts, its own chunk:
 * nobody who leaves enhanced noise suppression off downloads it). A
 * failure is forgotten, so turning it on again tries again.
 */
function loadDenoiserOnce(): Promise<Denoiser> {
  denoiser ??= import("./denoiser.ts").then((m) => m.loadDenoiser());
  denoiser.catch(() => (denoiser = null));
  return denoiser;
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
   * Our own steps: input gain (#305) and enhanced noise suppression
   * (#304), as one processor (LiveKit takes one per track). Needs the
   * track published (LiveKit gives processors the room's AudioContext).
   * With gain 100 and no noise suppression there's no processor, so the
   * usual path has no Web Audio step. RNNoise is loaded only when asked
   * for; if it can't load or start, the gain goes on alone and the result
   * says it failed.
   */
  setEffects(effects: MicEffects): Promise<EffectsResult>;
}

/**
 * Give a LiveKit microphone track `MicProcessingControls`. The track itself
 * is returned (it is what gets published), with the methods added.
 */
export function withProcessing<T extends LiveKitMicLike>(
  track: T,
  {
    createChain = (options) => new MicChain(options),
    loadDenoiser = loadDenoiserOnce,
  }: {
    createChain?: (options: MicChainOptions) => MicChain;
    loadDenoiser?: () => Promise<Denoiser>;
  } = {},
): T & MicProcessingControls {
  const read = (): AppliedProcessing => {
    try {
      return appliedFrom(track.getSourceTrackSettings());
    } catch {
      return {};
    }
  };
  let chain: MicChain | null = null;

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

    async setEffects({ inputGain, denoise }) {
      const percent = clampGain(inputGain);
      let denoiser: Denoiser | null = null;
      let failed = false;
      if (denoise) {
        try {
          denoiser = await loadDenoiser();
        } catch (e) {
          console.warn("Couldn't load enhanced noise suppression", e);
          failed = true;
        }
      }
      try {
        await apply(percent, denoiser);
      } catch (e) {
        if (!denoiser) throw e;
        // RNNoise wouldn't start here (its worklet, or our 48 kHz
        // context): keep the gain alone
        console.warn("Couldn't start enhanced noise suppression", e);
        failed = true;
        denoiser = null;
        await apply(percent, null);
      }
      return { denoising: !!denoiser, failed };
    },
  };

  /** Make our processor what's asked: none, or a chain with these steps. */
  async function apply(percent: number, denoiser: Denoiser | null) {
    // LiveKit drops a processor with a stopped track: ours may be gone
    if (chain && track.getProcessor() !== chain) chain = null;
    if (percent === 100 && !denoiser) {
      // nothing of ours to do: no processor, no Web Audio step
      if (chain) {
        chain = null;
        await track.stopProcessor();
      }
      return;
    }
    if (chain && chain.denoiser === denoiser) {
      chain.setGain(percent);
      return;
    }
    // a new chain: LiveKit sets it up, then swaps it in for the old one
    // (whose processor stays if this one fails to start)
    const next = createChain({ gain: percent, denoiser });
    await track.setProcessor(next);
    chain = next;
  }
  return Object.assign(track, controls);
}
