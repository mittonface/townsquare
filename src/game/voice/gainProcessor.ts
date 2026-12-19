/**
 * Our input gain on the microphone (#305): a LiveKit audio TrackProcessor
 * that runs the captured track through a Web Audio GainNode and sends what
 * comes out. LiveKit gives it the room's AudioContext (it needs the track
 * published), restarts it on the new track after a restartTrack, and
 * destroys it when the track stops.
 *
 * Structurally a livekit-client `TrackProcessor<Track.Kind.Audio>`; typed
 * here without importing livekit-client, which loads on demand.
 */

export interface GainProcessorOptions {
  track: MediaStreamTrack;
  audioContext?: AudioContext;
}

/** How quickly a new gain is reached (seconds): fast, without a click. */
const RAMP_S = 0.02;

export class GainProcessor {
  readonly name = "townsquare-gain";
  processedTrack?: MediaStreamTrack;
  #percent: number;
  #context: AudioContext | null = null;
  #source: MediaStreamAudioSourceNode | null = null;
  #gain: GainNode | null = null;
  #destination: MediaStreamAudioDestinationNode | null = null;

  constructor(percent: number) {
    this.#percent = percent;
  }

  get percent(): number {
    return this.#percent;
  }

  async init({ track, audioContext }: GainProcessorOptions): Promise<void> {
    if (!audioContext) throw new Error("The gain needs an audio context");
    this.#context = audioContext;
    this.#source = audioContext.createMediaStreamSource(
      new MediaStream([track]),
    );
    this.#gain = audioContext.createGain();
    this.#gain.gain.value = this.#percent / 100;
    this.#destination = audioContext.createMediaStreamDestination();
    this.#source.connect(this.#gain);
    this.#gain.connect(this.#destination);
    this.processedTrack = this.#destination.stream.getAudioTracks()[0];
  }

  async restart(options: GainProcessorOptions): Promise<void> {
    await this.destroy();
    await this.init(options);
  }

  async destroy(): Promise<void> {
    this.#source?.disconnect();
    this.#gain?.disconnect();
    this.processedTrack?.stop();
    this.#source = null;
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
