/**
 * Our own processing of the microphone (#304, #305), as one LiveKit audio
 * TrackProcessor (a track takes only one): the captured track runs through
 * Web Audio, source → [RNNoise] → gain → destination, and what comes out
 * is sent. The enhanced noise suppression step is there only when it is
 * on, and the whole chain only when something is on (micProcessing.ts), so
 * the usual path has no Web Audio step at all.
 *
 * LiveKit gives it the room's AudioContext (it needs the track published),
 * restarts it on the new track after a restartTrack, and destroys it when
 * the track stops. A muted (disabled) source track sends silence through.
 *
 * Structurally a livekit-client `TrackProcessor<Track.Kind.Audio>`; typed
 * here without importing livekit-client, which loads on demand.
 */
import { newAudioContext } from "./audioContext.ts";

export interface MicChainProcessorOptions {
  track: MediaStreamTrack;
  audioContext?: AudioContext;
}

/** RNNoise works on 48 kHz audio only (10 ms frames of 480 samples). */
export const RNNOISE_SAMPLE_RATE = 48000;

/**
 * Enhanced noise suppression, once loaded (denoiser.ts, on demand): the
 * RNNoise AudioWorklet and its WebAssembly.
 */
export interface Denoiser {
  /** Add the worklet module to `context` (once per context). */
  prepare(context: BaseAudioContext): Promise<void>;
  /** A new RNNoise node in `context` (prepared). */
  createNode(context: AudioContext): AudioNode & { destroy(): void };
}

export interface MicChainOptions {
  /** Our input gain, percent (100: as captured). */
  gain: number;
  /** RNNoise, when enhanced noise suppression is on. */
  denoiser?: Denoiser | null;
}

/** How quickly a new gain is reached (seconds): fast, without a click. */
const RAMP_S = 0.02;

/** Makes a context of our own (audioContext.ts's newAudioContext). */
export type ContextFactory = (
  options: AudioContextOptions,
) => { context: AudioContext; release: () => void } | null;

export class MicChain {
  readonly name = "townsquare-mic";
  processedTrack?: MediaStreamTrack;
  readonly denoiser: Denoiser | null;
  #percent: number;
  #newContext: ContextFactory;
  #context: AudioContext | null = null;
  /** Our own 48 kHz context, when the room's runs at another rate. */
  #own: { context: AudioContext; release: () => void } | null = null;
  #source: MediaStreamAudioSourceNode | null = null;
  #denoise: (AudioNode & { destroy(): void }) | null = null;
  #gain: GainNode | null = null;
  #destination: MediaStreamAudioDestinationNode | null = null;

  constructor(
    { gain, denoiser = null }: MicChainOptions,
    newContext: ContextFactory = newAudioContext,
  ) {
    this.#percent = gain;
    this.denoiser = denoiser;
    this.#newContext = newContext;
  }

  get percent(): number {
    return this.#percent;
  }

  /** Enhanced noise suppression is a step of this chain. */
  get denoising(): boolean {
    return !!this.denoiser;
  }

  /** The context the chain runs in (the room's, or our own 48 kHz one). */
  get context(): AudioContext | null {
    return this.#context;
  }

  async init({ track, audioContext }: MicChainProcessorOptions): Promise<void> {
    if (!audioContext) throw new Error("The microphone needs an audio context");
    try {
      await this.#build(track, this.#contextFor(audioContext));
    } catch (e) {
      await this.destroy();
      throw e;
    }
  }

  /**
   * RNNoise assumes 48 kHz and doesn't resample: at another rate (Safari
   * and some Windows outputs run the room's context at 44.1 kHz) its
   * frames would be the wrong length in time and it would suppress badly.
   * Then the chain runs in a 48 kHz context of its own: the browser
   * resamples the microphone into it, and the sent track out of it.
   */
  #contextFor(given: AudioContext): AudioContext {
    if (!this.denoiser || given.sampleRate === RNNOISE_SAMPLE_RATE) {
      return given;
    }
    this.#own = this.#newContext({ sampleRate: RNNOISE_SAMPLE_RATE });
    if (!this.#own) return given;
    // it starts suspended; joining voice (or this toggle) was a gesture
    void this.#own.context.resume().catch(() => {});
    return this.#own.context;
  }

  async #build(track: MediaStreamTrack, context: AudioContext) {
    this.#context = context;
    if (this.denoiser) await this.denoiser.prepare(context);
    this.#source = context.createMediaStreamSource(new MediaStream([track]));
    let last: AudioNode = this.#source;
    if (this.denoiser) {
      this.#denoise = this.denoiser.createNode(context);
      last.connect(this.#denoise);
      last = this.#denoise;
    }
    this.#gain = context.createGain();
    this.#gain.gain.value = this.#percent / 100;
    this.#destination = context.createMediaStreamDestination();
    last.connect(this.#gain);
    this.#gain.connect(this.#destination);
    this.processedTrack = this.#destination.stream.getAudioTracks()[0];
  }

  async restart(options: MicChainProcessorOptions): Promise<void> {
    await this.destroy();
    await this.init(options);
  }

  async destroy(): Promise<void> {
    this.#source?.disconnect();
    this.#denoise?.disconnect();
    this.#denoise?.destroy();
    this.#gain?.disconnect();
    this.processedTrack?.stop();
    if (this.#own) {
      this.#own.release();
      void this.#own.context.close().catch(() => {});
    }
    this.#own = null;
    this.#source = null;
    this.#denoise = null;
    this.#gain = null;
    this.#destination = null;
    this.#context = null;
    this.processedTrack = undefined;
  }

  /** Change the gain (percent) in place, without rebuilding anything. */
  setGain(percent: number): void {
    this.#percent = percent;
    if (!this.#gain || !this.#context) return;
    this.#gain.gain.setTargetAtTime(
      percent / 100,
      this.#context.currentTime,
      RAMP_S,
    );
  }
}
