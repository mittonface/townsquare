/**
 * Voice chat in a live game (#38, ADR 0001 section 6): one LiveKit room per
 * session, privacy enforced by each speaker's own track permissions.
 *
 * The server's view tells us, in `view.voice` (engine/voice.ts):
 * - `hearers`: who may hear us. We pass exactly them to
 *   `setTrackSubscriptionPermissions(false, …)` after connecting and before
 *   publishing, and again whenever a view changes the lists (`voiceKey`),
 *   so LiveKit refuses anyone else.
 * - `hearing`: whom we should hear. We connect with `autoSubscribe: false`
 *   and subscribe to those speakers' microphones only, unsubscribing the
 *   moment someone leaves the list.
 *
 * Cameras (#129) work the same way with their own lists: `viewers` may
 * take our camera and we subscribe to the cameras of `seeing`. Permissions
 * are per track (trackPermissions): a hearer gets our microphone's sid, a
 * viewer our camera's, and a track we just published is allowed to nobody
 * until the next call names its sid. We publish the camera only while
 * they want it and `canPublishVideo` holds (the server enforces that with
 * our grant), with simulcast, so small tiles take a low layer.
 *
 * Spectators get a listen-only token under an opaque listener id: they
 * never publish. The microphone is only asked for when someone who may
 * speak joins (or first unmutes), never before.
 *
 * Identity changes (ADR 0001 section 7):
 * - A spectator's listener id is retired whenever they move; their view
 *   then has no identity, and we ask for a token again, which comes with a
 *   new id.
 * - A role change to or from spectator ends voice: the server removes us
 *   and we don't rejoin by ourselves. Rejoining at once would make our new
 *   identity appear in everyone's lists right as the old one vanished,
 *   linking a spectator's listener id to a named member.
 *
 * Push to talk (#303): the microphone stays published and muted, and is
 * unmuted only while they hold the key or button (`setTalking`). Muting
 * a published LiveKit track only disables it (we keep LiveKit's
 * `stopMicTrackOnMute` off), so talking starts at once: no new device,
 * no renegotiation, and the same track sid, already in our allow list.
 * Others just see us muted while idle: the mode is never sent anywhere.
 *
 * Reconnects: LiveKit resumes dropped connections itself (`Reconnecting` /
 * `Reconnected`); the microphone is muted meanwhile and the allow list sent
 * again before it is unmuted, since a fully re-joined participant starts
 * out allowing everyone. If LiveKit gives up we join again with a fresh
 * token, backing off. If the server removes us (signed out, gone too long)
 * we stop.
 */
import { shallowReadonly, shallowRef, type Ref } from "vue";
import type { VoiceView } from "../../../engine/index.ts";
import type { VoiceTokenResult } from "../remoteClient.ts";
import {
  DEFAULT_MIC_PROCESSING,
  PROCESSING_KEYS,
  browserSwitches,
  type AppliedProcessing,
  type BrowserProcessing,
  type MicProcessing,
} from "./audioSettings.ts";
import type { MicEffects, MicProcessingControls } from "./micProcessing.ts";
import { micCapture, type DeviceKind, type InputKind } from "./devices.ts";

// ------------------------------------------- the parts of LiveKit we use

/** livekit-client's RoomEvent values we listen to. */
export const EVENTS = {
  ParticipantConnected: "participantConnected",
  TrackPublished: "trackPublished",
  TrackSubscribed: "trackSubscribed",
  TrackUnsubscribed: "trackUnsubscribed",
  TrackMuted: "trackMuted",
  TrackUnmuted: "trackUnmuted",
  ActiveSpeakersChanged: "activeSpeakersChanged",
  LocalTrackUnpublished: "localTrackUnpublished",
  Reconnecting: "reconnecting",
  Reconnected: "reconnected",
  Disconnected: "disconnected",
} as const;

/** livekit-client's DisconnectReason values we treat specially. */
export const DISCONNECT = {
  CLIENT_INITIATED: 1,
  DUPLICATE_IDENTITY: 2,
  PARTICIPANT_REMOVED: 4,
} as const;

/**
 * After the server removes us, how long to wait for a view explaining why
 * (a spectator who moved needs a new id) before giving up.
 */
export const REMOVED_WAIT_MS = 3000;

export interface PublicationLike {
  readonly kind: string; // "audio" | "video"
  /** "microphone", "camera", …; cameras are the only video we take. */
  readonly source?: string;
  /** The publisher muted it. */
  readonly isMuted?: boolean;
  /** Which simulcast layer to take: 0 low, 1 medium, 2 high (VideoQuality). */
  setVideoQuality?(quality: number): void;
  setSubscribed(subscribed: boolean): void;
}

export interface ParticipantLike {
  readonly identity: string;
  readonly trackPublications: Map<string, PublicationLike>;
}

/** A track we can show or play: LiveKit's attach and detach. */
export interface MediaTrackLike {
  attach(element?: HTMLMediaElement): HTMLMediaElement;
  detach(element?: HTMLMediaElement): HTMLMediaElement[];
}

/**
 * A remote microphone (LiveKit's RemoteAudioTrack). With web audio mixing
 * (index.ts) `setVolume` sets the track's gain node, so 0..2 works;
 * without it, it sets the elements' `volume`, which can't go above 1.
 */
export type RemoteAudioTrackLike = MediaTrackLike & {
  setVolume(volume: number): void;
};

export interface MicrophoneLike extends Partial<MicProcessingControls> {
  readonly isMuted: boolean;
  mute(): Promise<unknown>;
  unmute(): Promise<unknown>;
  stop(): void;
  /**
   * The captured track (with our gain on it, if any): the private setup
   * (#308) previews a clone of it rather than capture the device again.
   */
  readonly mediaStreamTrack?: MediaStreamTrack;
  /**
   * Capture again with these options (LiveKit's restartTrack): a new device
   * (#308) swapped in under the same sender, so the same track sid and no
   * new publication; the mute stays as it was.
   */
  restartTrack?(options?: object): Promise<unknown>;
}

/** Our camera: a local track we publish and can show ourselves. */
export type CameraLike = MicrophoneLike & MediaTrackLike;

/**
 * Who may subscribe to which of our tracks (livekit-client's
 * ParticipantTrackPermission). `allowedTrackSids` is always given: LiveKit
 * reads a missing one as "every track".
 */
export interface TrackPermission {
  participantIdentity: string;
  allowAll: false;
  allowedTrackSids: string[];
}

export interface RoomLike {
  readonly remoteParticipants: Map<string, ParticipantLike>;
  readonly localParticipant: {
    setTrackSubscriptionPermissions(
      allParticipantsAllowed: boolean,
      permissions: TrackPermission[],
    ): void;
    publishTrack(
      track: MicrophoneLike,
      options: object,
    ): Promise<{ trackSid?: string } | undefined | void>;
    unpublishTrack(track: MicrophoneLike, stop?: boolean): Promise<unknown>;
  };
  /** Play remote audio through another output (#308; Chromium only). */
  switchActiveDevice?(
    kind: string,
    deviceId: string,
    exact?: boolean,
  ): Promise<boolean>;
  connect(url: string, token: string, options: object): Promise<void>;
  disconnect(): Promise<void>;
  startAudio(): Promise<void>;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  on(event: string, listener: (...args: any[]) => void): unknown;
  removeAllListeners(): unknown;
}

/** What a VoiceClient needs from the app and from LiveKit. */
export interface VoiceDeps {
  /** A token from the game server (session.voiceToken()). */
  token(): Promise<VoiceTokenResult>;
  /** A new, unconnected room. */
  createRoom(): Promise<RoomLike> | RoomLike;
  /**
   * The microphone, asking the browser's permission, with the browser's
   * processing set as given (#304, #305), on the chosen device if any
   * (#308; the system default if it isn't there).
   */
  createMicrophone(
    processing: BrowserProcessing,
    deviceId?: string,
  ): Promise<MicrophoneLike>;
  /** How the microphone is processed to start with (the saved settings). */
  processing?: MicProcessing;
  /**
   * The camera, asking the browser's permission (#129), on the chosen
   * device if any (#308), as createMicrophone.
   */
  createCamera?(deviceId?: string): Promise<CameraLike>;
  /**
   * restartTrack options for the camera on a device that must be had
   * (#308); none: the system default.
   */
  cameraCapture?(deviceId: string | undefined): Promise<object> | object;
  /** publishTrack options for the camera (simulcast layers, codec). */
  cameraOptions?(): Promise<object> | object;
  /** Where to put the <audio> elements of the speakers we hear. */
  audioContainer?: () => HTMLElement;
  /**
   * Remote audio plays through web audio (the room's `webAudioMix`, #306):
   * gains up to 2 work and the elements stay muted. Otherwise it plays
   * through the elements, whose volume can't go above 1 (and which iOS
   * ignores), so 0 also mutes them. Defaults to false.
   */
  webAudio?: () => boolean;
  /** Delay before rejoining after attempt `n` (0-based). */
  retryDelayMs?: (attempt: number) => number;
}

// ------------------------------------------------------------------ state

export type VoiceStatus =
  /** Not in voice. */
  | "off"
  | "connecting"
  | "on"
  /** Lost the connection; LiveKit or we are getting it back. */
  | "reconnecting";

export interface VoiceState {
  status: VoiceStatus;
  /** Our microphone is muted (or we haven't one yet). */
  muted: boolean;
  /**
   * We silenced everyone else, for us only (deafened). Kept across leaving
   * and rejoining within the session. Nothing others hear changes.
   */
  deafened: boolean;
  /** We may speak (from view.voice); false for spectators. */
  canPublish: boolean;
  /**
   * Identities speaking right now that we may hear, and ourselves. Never
   * anyone outside `view.voice.hearing`.
   */
  speaking: string[];
  /**
   * Why voice stopped or the microphone failed: "mic_denied",
   * "voice_disabled", "joined_elsewhere", "role_changed", "removed",
   * "unavailable", …; null when fine.
   */
  error: string | null;
  /** They want their camera on (kept across rejoins and night). */
  cameraWanted: boolean;
  /** Our camera is published now. */
  cameraOn: boolean;
  /** We may publish a camera now (view.voice.canPublishVideo). */
  canPublishVideo: boolean;
  /** Why the camera failed: "camera_denied" or "camera_unavailable". */
  cameraError: string | null;
  /**
   * The cameras to show, by identity: those we subscribe to (never anyone
   * outside `view.voice.seeing`), and our own while it's published.
   */
  videos: Readonly<Record<string, MediaTrackLike>>;
  /**
   * Identities in `hearing` whose microphone is muted: as last received,
   * kept while we don't receive it (#303). The app hides them at night
   * (index.ts `forViewer`).
   */
  mutedMics: string[];
  /**
   * What the browser says it applies to our microphone (#304, #305): a
   * switch it doesn't report is missing. Null without a microphone.
   */
  micProcessing: AppliedProcessing | null;
  /** A change of the microphone's processing is being applied. */
  micProcessingBusy: boolean;
  /**
   * Enhanced noise suppression (#304) is wanted but couldn't load or
   * start here, so the browser's noise suppression stands in.
   */
  enhancedNoiseFailed: boolean;
  /**
   * Push to talk (#303): the microphone sends only while held. Local only,
   * kept across leaving and rejoining.
   */
  pushToTalk: boolean;
  /** In push to talk, held and sending now (local only, never sent). */
  talking: boolean;
}

const OFF: VoiceState = Object.freeze({
  status: "off",
  muted: true,
  deafened: false,
  canPublish: false,
  speaking: [],
  error: null,
  cameraWanted: false,
  cameraOn: false,
  canPublishVideo: false,
  cameraError: null,
  videos: {},
  mutedMics: [],
  micProcessing: null,
  micProcessingBusy: false,
  enhancedNoiseFailed: false,
  pushToTalk: false,
  talking: false,
});

/**
 * Our tracks' subscription permissions (#129): each identity in our
 * `hearers` may take our microphone, each in our `viewers` our camera, and
 * nothing else. A track we haven't published (no sid yet) is allowed to
 * nobody, so a new track starts hidden until the next call names it.
 */
export function trackPermissions(
  voice: Pick<VoiceView, "hearers" | "viewers">,
  sids: { microphone?: string | null; camera?: string | null },
): TrackPermission[] {
  const hear = new Set(voice.hearers);
  const view = new Set(voice.viewers);
  return [...new Set([...hear, ...view])].sort().map((identity) => ({
    participantIdentity: identity,
    allowAll: false,
    allowedTrackSids: [
      ...(hear.has(identity) && sids.microphone ? [sids.microphone] : []),
      ...(view.has(identity) && sids.camera ? [sids.camera] : []),
    ],
  }));
}

/**
 * What in `view.voice` the voice client acts on. Every view brings a new
 * voice object (a chat message, a vote…); only a change here is worth a
 * LiveKit signalling message (#168).
 */
export const voiceKey = (voice: VoiceView): string =>
  JSON.stringify([
    voice.identity,
    voice.canPublish,
    voice.canPublishVideo,
    voice.hearers,
    voice.viewers,
    voice.hearing,
    voice.seeing,
  ]);

/** No steps of ours on the microphone: no processor. */
const NO_EFFECTS: MicEffects = Object.freeze({
  inputGain: 100,
  denoise: false,
});

const sameEffects = (a: MicEffects, b: MicEffects) =>
  a.inputGain === b.inputGain && a.denoise === b.denoise;

const sameProcessing = (a: BrowserProcessing, b: BrowserProcessing | null) =>
  !!b && PROCESSING_KEYS.every((key) => a[key] === b[key]);

const sameList = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((x, i) => x === b[i]);

/** Is this remote publication a camera? (No other video is taken.) */
const isCamera = (p: PublicationLike) =>
  p.kind === "video" && p.source === "camera";

/** Retries of a camera LiveKit refused (the grant may be on its way). */
export const MAX_CAMERA_RETRIES = 5;
export const CAMERA_RETRY_MS = 1000;

/**
 * livekit-client's VideoQuality. Cameras are taken at LOW (the 180p layer,
 * enough for the cards by the tokens) unless the focus view shows them
 * large (setFocused), which takes HIGH. We choose the layer ourselves
 * rather than with adaptiveStream: its visibility check left some cards
 * paused for good although they were on screen (#142).
 */
export const VIDEO_QUALITY = { LOW: 0, HIGH: 2 } as const;

/**
 * How long push to talk keeps sending after the key or button is let go
 * (#303), so the last word isn't clipped. A release because the window
 * lost focus or was hidden is never delayed.
 */
export const PTT_RELEASE_MS = 150;

/** How many times we rejoin in a row before giving up. */
export const MAX_REJOINS = 5;

const defaultDelay = (attempt: number) => Math.min(30_000, 1000 * 2 ** attempt);

export class VoiceClient {
  readonly state: Readonly<Ref<VoiceState>>;
  readonly #state = shallowRef<VoiceState>(OFF);
  readonly #deps: VoiceDeps;
  /** The latest view.voice. */
  #voice: VoiceView | null = null;
  /** voiceKey of the lists last applied to the room (#168). */
  #appliedKey: string | null = null;
  /** What the current room connection was made for. */
  #joinedAs: VoiceView | null = null;
  /** The identity we last connected as (kept while rejoining). */
  #lastIdentity: string | null = null;
  /** Whether we may speak, as when they pressed the button. */
  #role: boolean | null = null;
  /** A join is under way: it reads the latest view itself. */
  #joining = false;
  #room: RoomLike | null = null;
  #mic: MicrophoneLike | null = null;
  /** The person wants to be in voice (they pressed the button). */
  #wanted = false;
  /** Bumped by every join and leave: stale async work checks it. */
  #generation = 0;
  #rejoins = 0;
  #retryTimer: ReturnType<typeof setTimeout> | null = null;
  /** A pending camera retry (#retryCameraLater). */
  #cameraTimer: ReturnType<typeof setTimeout> | null = null;
  /** Publish a microphone when (re)joining: they have opted to speak. */
  #useMic = false;
  /** They muted themselves (kept across rejoins). */
  #wantMuted = false;
  /** Deafened: remote audio is silenced locally (kept across rejoins). */
  #deafened = false;
  /** Deafening muted a live microphone, which undeafening unmutes again. */
  #mutedByDeafen = false;
  /** Push to talk (#303): the microphone sends only while `#held`. */
  #pushToTalk = false;
  /** The push-to-talk key or button is held (and was accepted). */
  #held = false;
  /** The release tail (PTT_RELEASE_MS) under way. */
  #releaseTimer: ReturnType<typeof setTimeout> | null = null;
  /** The running #syncMic loop, which later calls share. */
  #micSync: Promise<void> | null = null;
  /** A microphone being asked for and published outside a join. */
  #micPending: Promise<boolean> | null = null;
  /**
   * The microphones we receive, by identity, and the <audio> element each
   * plays through (null until it is first audible: see #playOrHold).
   */
  readonly #audio = new Map<
    string,
    { track: RemoteAudioTrackLike; element: HTMLMediaElement | null }
  >();
  /**
   * The viewer's own playback gain for each person (#306), 0..2 (1 when
   * absent). Local only: never sent anywhere. Kept across rejoins.
   */
  #volumes = new Map<string, number>();
  /**
   * Whose microphone we receive. At night `hearing` also names players who
   * are with a storyteller (so the view doesn't say who, #164); their allow
   * list leaves us out, so LiveKit never sends their track, and they must
   * not be shown speaking.
   */
  readonly #receiving = new Set<string>();
  /** Everyone LiveKit last reported speaking in the whole room. */
  #roomSpeakers: string[] = [];
  /** Our published microphone's track sid (for its permissions). */
  #micSid: string | null = null;
  /** Our camera, while it's published (or being published). */
  #camera: CameraLike | null = null;
  #cameraSid: string | null = null;
  /** They want the camera on. */
  #wantCamera = false;
  /** A camera publish is under way. */
  #cameraBusy = false;
  /** Failed camera publishes in a row (#retryCameraLater). */
  #cameraRetries = 0;
  /** Identities the focus view shows large: their cameras at HIGH. */
  #focused = new Set<string>();
  /** How they want the microphone processed (#304, #305). */
  #processing: MicProcessing;
  /** The browser switches last asked of the current microphone. */
  #micSwitches: BrowserProcessing | null = null;
  /** Our steps on the current microphone (none: gain 100, no RNNoise). */
  #micEffects: MicEffects = NO_EFFECTS;
  /**
   * Enhanced noise suppression couldn't load or start: the browser's
   * stands in, until they turn it off and on again (a new try).
   */
  #enhancedFailed = false;
  /** The current microphone is published (a processor can go on it). */
  #micPublished = false;
  /** Processing changes, one after another (#queueProcessing). */
  #processingQueue: Promise<void> = Promise.resolve();
  #processingRun = 0;
  /** The devices to use (#308): none for a kind is the system default. */
  readonly #devices: Partial<Record<DeviceKind, string>> = {};
  /** The device the current microphone was captured from. */
  #micDevice: string | undefined;
  /** The device the current camera was captured from. */
  #cameraDevice: string | undefined;
  /** The camera is paused for the setup's preview (#308, iOS). */
  #cameraPaused = false;

  constructor(deps: VoiceDeps) {
    this.#deps = deps;
    this.#processing = { ...(deps.processing ?? DEFAULT_MIC_PROCESSING) };
    this.state = shallowReadonly(this.#state);
  }

  /** The current view's voice lists (call on every view). */
  update(voice: VoiceView | null): void {
    const previous = this.#voice;
    this.#voice = voice;
    // most views change nothing voice cares about: no LiveKit message
    if (
      voice &&
      previous &&
      this.#appliedKey !== null &&
      voiceKey(voice) === this.#appliedKey
    ) {
      return;
    }
    if (!this.#wanted) return;
    if (!voice) {
      // not a member any more: nothing to say or hear
      this.leave();
      return;
    }
    if (this.#role !== null && voice.canPublish !== this.#role) {
      // promoted, stepped down…: the server removes our old identity; the
      // person joins again when they choose to (see the top of the file)
      this.leave();
      this.#set({ error: "role_changed" });
      return;
    }
    if (this.#joining) return;
    if (this.#lastIdentity !== null && voice.identity !== this.#lastIdentity) {
      // a spectator who moved: their listener id was retired; get a new one
      void this.#join();
      return;
    }
    if (previous !== voice) {
      if (voice.canPublishVideo && !previous?.canPublishVideo) {
        this.#cameraRetries = 0;
      }
      this.#applyLists();
      void this.#syncCamera();
    }
  }

  /**
   * The people the focus view shows large (#129): their cameras are taken
   * at the high layer, everyone else's at the low one.
   */
  setFocused(identities: string[]): void {
    const next = new Set(identities);
    const changed = [...new Set([...next, ...this.#focused])].filter(
      (id) => next.has(id) !== this.#focused.has(id),
    );
    this.#focused = next;
    const room = this.#room;
    if (!room) return;
    for (const id of changed) {
      const participant = room.remoteParticipants.get(id);
      for (const publication of participant?.trackPublications.values() ?? []) {
        if (isCamera(publication)) this.#setQuality(id, publication);
      }
    }
  }

  #setQuality(identity: string, publication: PublicationLike) {
    publication.setVideoQuality?.(
      this.#focused.has(identity) ? VIDEO_QUALITY.HIGH : VIDEO_QUALITY.LOW,
    );
  }

  /**
   * Turn our camera on or off (#129). On asks for the camera the first
   * time, and publishes it whenever the game allows (by day, or at night in
   * a storyteller conversation); otherwise it waits, wanted, until then.
   */
  async setCamera(on: boolean): Promise<void> {
    this.#wantCamera = on;
    this.#cameraRetries = 0;
    this.#set({ cameraWanted: on, cameraError: null });
    await this.#syncCamera();
  }

  /**
   * Join the voice room. Asks for the microphone first if we may speak
   * (the browser prompts the first time). Resolves once connected, or
   * with `state.error` set.
   */
  async join({ muted = false }: { muted?: boolean } = {}): Promise<void> {
    if (!this.#voice) return;
    this.#wanted = true;
    this.#rejoins = 0;
    this.#role = this.#voice.canPublish;
    this.#useMic = this.#voice.canPublish;
    // deafened people start with the microphone muted too; joining muted
    // (#308) stays muted when they undeafen
    this.#wantMuted = this.#deafened || muted;
    this.#mutedByDeafen = this.#deafened && !muted;
    this.#set({ error: null });
    await this.#join();
  }

  /** Leave the voice room and release the microphone. */
  leave(): void {
    this.#wanted = false;
    this.#generation++;
    this.#clearRetry();
    this.#teardown();
    this.#useMic = false;
    this.#role = null;
    this.#lastIdentity = null;
    this.#joining = false;
    this.#held = false;
    this.#clearRelease();
    this.#state.value = {
      ...OFF,
      deafened: this.#deafened,
      cameraWanted: this.#wantCamera,
      pushToTalk: this.#pushToTalk,
      error: this.#state.value.error,
    };
  }

  /**
   * Mute or unmute (open mic); unmuting the first time asks for the
   * microphone. In push to talk the microphone follows the key instead,
   * so this does nothing.
   */
  async setMuted(muted: boolean): Promise<void> {
    if (!this.#room || !this.#joinedAs?.canPublish) return;
    if (this.#pushToTalk) return;
    this.#wantMuted = muted;
    this.#mutedByDeafen = false;
    // while reconnecting nobody may hear us until the allow list is sent
    // again: Reconnected unmutes (#micShouldSend)
    if (!muted && !(await this.#ensureMic())) return;
    if (!muted) this.#set({ error: null });
    await this.#syncMic();
  }

  /**
   * Switch push to talk on or off (#303). On, the microphone is muted until
   * held (`setTalking`); off, it goes back to their open-mic choice. Kept
   * across leaving and rejoining.
   */
  async setPushToTalk(on: boolean): Promise<void> {
    if (on === this.#pushToTalk) return;
    this.#pushToTalk = on;
    this.#held = false;
    this.#clearRelease();
    this.#set({ pushToTalk: on });
    await this.#syncMic();
  }

  /**
   * Push to talk (#303): the key or button is held (true) or let go
   * (false). A press does nothing unless push to talk is on, we may speak
   * and we aren't deafened (deafen wins); the first press asks for the
   * microphone if we haven't one. A release is never refused; it lets the
   * microphone send for PTT_RELEASE_MS more, unless `immediate` (the
   * window lost focus or was hidden).
   */
  async setTalking(
    held: boolean,
    { immediate = false }: { immediate?: boolean } = {},
  ): Promise<void> {
    if (!held) {
      if (!this.#held) {
        this.#clearRelease();
        return;
      }
      if (immediate) {
        this.#clearRelease();
        this.#held = false;
        await this.#syncMic();
        return;
      }
      this.#releaseTimer ??= setTimeout(() => {
        this.#releaseTimer = null;
        this.#held = false;
        void this.#syncMic();
      }, PTT_RELEASE_MS);
      return;
    }
    this.#clearRelease();
    if (!this.#pushToTalk || this.#deafened) return;
    if (!this.#room || !this.#joinedAs?.canPublish) return;
    this.#held = true;
    if (!this.#mic) {
      // asked for now: the key may well be let go during the prompt, and
      // the new microphone goes out muted unless still held
      if (!(await this.#ensureMic())) return;
      this.#set({ error: null });
    }
    await this.#syncMic();
  }

  /**
   * Silence everyone else for us only (deafen), or hear them again. Never
   * changes what others hear. Deafening also mutes the microphone, which
   * can then be unmuted on its own; undeafening unmutes it again unless
   * the person has chosen since.
   */
  async setDeafened(deafened: boolean): Promise<void> {
    if (deafened === this.#deafened) return;
    this.#deafened = deafened;
    this.#applyDeafened();
    this.#set({ deafened });
    const speaker = this.#joinedAs?.canPublish ?? this.#voice?.canPublish;
    if (!speaker) return;
    // the open-mic choice is kept the same way in push to talk, for when
    // it's turned off
    if (deafened) {
      this.#mutedByDeafen = !this.#wantMuted;
      this.#wantMuted = true;
      // deafen wins: a held push to talk is let go, and stays let go
      this.#held = false;
      this.#clearRelease();
    } else if (this.#mutedByDeafen) {
      this.#mutedByDeafen = false;
      this.#wantMuted = false;
      if (!this.#pushToTalk && this.#room && !(await this.#ensureMic())) {
        return;
      }
    }
    await this.#syncMic();
  }

  /** How they want the microphone processed. */
  get micProcessing(): Readonly<MicProcessing> {
    return this.#processing;
  }

  /**
   * Change how the microphone is processed (#304, #305): live, on the
   * published track, without leaving the room or republishing. Without a
   * microphone (listening only, or not in voice) the next one uses it.
   * Resolves once applied; `state.micProcessing` then says what the
   * browser did.
   */
  async setMicProcessing(processing: MicProcessing): Promise<void> {
    // turning enhanced noise suppression off forgets a failure, so turning
    // it on again tries again
    if (!processing.enhancedNoiseSuppression) this.#setEnhancedFailed(false);
    this.#processing = { ...processing };
    await this.#queueProcessing();
  }

  /**
   * How loud each person plays for us (#306), in percent by identity (100
   * when absent). Purely local playback gain: LiveKit, the server and
   * everyone else see nothing of it. Applied at once to the microphones we
   * receive, and to every one we receive later (a place change, a rejoin).
   * Deafen still silences everyone (#gainFor).
   */
  setVolumes(volumes: Readonly<Record<string, number>>): void {
    const next = new Map<string, number>();
    for (const [id, percent] of Object.entries(volumes)) {
      if (typeof percent !== "number" || !Number.isFinite(percent)) continue;
      const gain = Math.min(2, Math.max(0, percent / 100));
      if (gain !== 1) next.set(id, gain);
    }
    const changed = [
      ...new Set([...next.keys(), ...this.#volumes.keys()]),
    ].filter((id) => next.get(id) !== this.#volumes.get(id));
    this.#volumes = next;
    for (const id of changed) this.#applyGain(id);
  }

  /** The device used for `kind` (undefined: the system default). */
  device(kind: DeviceKind): string | undefined {
    return this.#devices[kind];
  }

  /**
   * Use another microphone, camera or speakers (#308), or the system
   * default (undefined). A live microphone or camera is captured again from
   * it and swapped in under the same sender: the same track sid and
   * permissions, nothing published or unpublished, and the microphone's
   * mute and push to talk as they were. Every later capture (a rejoin, the
   * camera coming back at dawn) uses it too. Resolves false if the device
   * couldn't be used: the one before stays.
   */
  async setDevice(
    kind: DeviceKind,
    deviceId: string | undefined,
  ): Promise<boolean> {
    const previous = this.#devices[kind];
    if (deviceId) this.#devices[kind] = deviceId;
    else delete this.#devices[kind];
    let ok: boolean;
    if (kind === "audiooutput") ok = await this.#applyOutput();
    else if (kind === "audioinput") ok = await this.#queueMicSwitch();
    else ok = await this.#switchCamera();
    // put the one before back, unless another choice came meanwhile
    if (!ok && this.#devices[kind] === deviceId) {
      if (previous) this.#devices[kind] = previous;
      else delete this.#devices[kind];
    }
    return ok;
  }

  /**
   * Our live microphone or camera track, for the setup's private preview
   * (#308) to clone; null when there is none.
   */
  liveTrack(kind: InputKind): MediaStreamTrack | null {
    const track = kind === "audioinput" ? this.#mic : this.#camera;
    return track?.mediaStreamTrack ?? null;
  }

  /**
   * Pause our published camera, or resume it (#308): on iOS previewing
   * another camera stops the live one, so the setup pauses it first.
   * Others see it paused (muted), as while reconnecting; nothing is
   * unpublished.
   */
  async setCameraPaused(paused: boolean): Promise<void> {
    if (paused === this.#cameraPaused) return;
    this.#cameraPaused = paused;
    const camera = this.#camera;
    if (!camera || this.#cameraBusy) return;
    try {
      if (paused) await camera.mute();
      else if (this.#state.value.status === "on") await camera.unmute();
    } catch (e) {
      console.warn("Couldn't pause or resume the camera", e);
    }
    // a camera chosen while paused
    if (!paused) await this.#switchCamera();
  }

  /** Stop everything; the client can't be used afterwards. */
  dispose(): void {
    this.leave();
  }

  // ---------------------------------------------------------- internals

  /** Patch the state; a patch that changes nothing keeps the same object. */
  #set(patch: Partial<VoiceState>) {
    const current = this.#state.value;
    const keys = Object.keys(patch) as (keyof VoiceState)[];
    if (keys.every((key) => Object.is(current[key], patch[key]))) return;
    this.#state.value = { ...current, ...patch };
  }

  /** The person wants the microphone sending (whether or not it may now). */
  #micWanted(): boolean {
    return this.#pushToTalk ? this.#held && !this.#deafened : !this.#wantMuted;
  }

  /**
   * The one rule for whether our microphone sends: they want it to, it is
   * there, we may speak, and we're connected (while reconnecting nobody
   * may hear us until the allow list is sent again).
   */
  #micShouldSend(): boolean {
    return (
      !!this.#mic &&
      !!this.#room &&
      !!this.#joinedAs?.canPublish &&
      this.#state.value.status === "on" &&
      this.#micWanted()
    );
  }

  /**
   * `muted` and `talking` for the state: `muted` is their wish while
   * (re)connecting, as the track is otherwise (#syncMic keeps them equal).
   */
  #micState(): Pick<VoiceState, "muted" | "talking"> {
    return {
      muted: !this.#mic || !this.#micWanted(),
      talking: this.#pushToTalk && this.#micShouldSend(),
    };
  }

  /**
   * Mute or unmute the microphone to match #micShouldSend. One loop at a
   * time, which reads the rule again after each step, so the latest wish
   * wins however quickly it changes (a quick press and release ends muted).
   */
  #syncMic(): Promise<void> {
    this.#set(this.#micState());
    this.#micSync ??= this.#syncMicLoop();
    return this.#micSync;
  }

  async #syncMicLoop(): Promise<void> {
    // let #syncMic note this loop before it can end
    await Promise.resolve();
    try {
      // bounded, in case a track ever ignores its mute: the next change
      // syncs again
      for (let step = 0; step < 20; step++) {
        const mic = this.#mic;
        if (!mic) break;
        const send = this.#micShouldSend();
        if (mic.isMuted !== send) break;
        try {
          await (send ? mic.unmute() : mic.mute());
        } catch (e) {
          console.warn("Couldn't (un)mute the microphone", e);
          break;
        }
        // and again, with whatever microphone we have now (a rejoin may
        // have replaced it meanwhile)
      }
    } finally {
      this.#micSync = null;
      this.#set(this.#micState());
    }
  }

  /**
   * A published microphone, asking for it first if we haven't one (one
   * request at a time). False if refused or we left meanwhile.
   */
  #ensureMic(): Promise<boolean> {
    if (this.#mic) return Promise.resolve(true);
    const room = this.#room;
    if (!room) return Promise.resolve(false);
    this.#micPending ??= (async () => {
      const generation = this.#generation;
      try {
        const ok = await this.#publishMicrophone(room);
        if (!ok || generation !== this.#generation) return false;
        this.#useMic = true;
        return true;
      } finally {
        this.#micPending = null;
      }
    })();
    return this.#micPending;
  }

  #clearRelease() {
    if (this.#releaseTimer !== null) clearTimeout(this.#releaseTimer);
    this.#releaseTimer = null;
  }

  async #join(): Promise<void> {
    const generation = ++this.#generation;
    this.#joining = true;
    try {
      await this.#connect(generation);
    } finally {
      if (generation === this.#generation) this.#joining = false;
    }
  }

  async #connect(generation: number): Promise<void> {
    this.#clearRetry();
    this.#teardown();
    const voice = this.#voice;
    if (!voice) return;
    if (!voice.canPublish) this.#useMic = false;
    this.#set({
      status: this.#rejoins ? "reconnecting" : "connecting",
      canPublish: voice.canPublish,
      canPublishVideo: voice.canPublishVideo,
      muted: !this.#useMic || !this.#micWanted(),
      talking: false,
      speaking: [],
      error: null,
    });
    // the microphone first: if it's refused we still join, to listen
    let micError: string | null = null;
    if (this.#useMic) {
      try {
        this.#mic = await this.#createMicrophone();
      } catch (e) {
        console.warn("No microphone", e);
        micError = "mic_denied";
        this.#useMic = false;
      }
      if (generation !== this.#generation) {
        this.#mic?.stop();
        this.#mic = null;
        return;
      }
    }

    const token = await this.#deps.token();
    if (generation !== this.#generation) return;
    if (!token.ok) {
      if (token.error === "voice_disabled") {
        this.leave();
        this.#set({ error: "voice_disabled" });
        return;
      }
      return this.#retryLater(token.error);
    }
    // the token's identity is what the server says now; wait for the view
    // that matches it if they differ (e.g. a role change in flight)
    const current = this.#voice;
    if (!current || current.identity !== token.identity) {
      return this.#retryLater("identity_changed");
    }

    const room = await this.#deps.createRoom();
    if (generation !== this.#generation) return;
    this.#room = room;
    this.#joinedAs = current;
    this.#lastIdentity = current.identity;
    this.#listen(room, generation);
    try {
      await room.connect(token.url, token.token, { autoSubscribe: false });
    } catch (e) {
      if (generation !== this.#generation) return;
      console.warn("Couldn't join voice", e);
      this.#teardown();
      return this.#retryLater("unavailable");
    }
    if (generation !== this.#generation) return;
    // nobody may hear us until we say who may, and before we publish
    this.#applyLists();
    void room.startAudio().catch(() => {});
    this.#rejoins = 0;
    this.#set({ status: "on", error: micError });
    if (this.#devices.audiooutput) void this.#applyOutput();

    if (this.#mic && current.canPublish) {
      // a rejoin keeps the person's mute choice; push to talk goes out
      // muted (#publishMicrophone)
      await this.#publishMicrophone(room);
      if (generation !== this.#generation) return;
      await this.#syncMic();
      if (generation !== this.#generation) return;
      this.#setApplied(this.#mic?.appliedProcessing?.() ?? null);
    } else {
      this.#set({ muted: true, talking: false });
    }
    // and the camera, if they had it on
    await this.#syncCamera();
  }

  /** Publish our microphone (asking for it if needed). */
  async #publishMicrophone(room: RoomLike): Promise<boolean> {
    try {
      this.#mic ??= await this.#createMicrophone();
    } catch (e) {
      console.warn("No microphone", e);
      this.#set({ error: "mic_denied" });
      return false;
    }
    if (this.#room !== room) return false;
    // a microphone that shouldn't send yet (muted, push to talk not held,
    // reconnecting) goes out muted: never a moment of open microphone
    if (!this.#micShouldSend() && !this.#mic.isMuted) {
      await this.#mic.mute();
      if (this.#room !== room) return false;
    }
    // the permissions went out after connecting; send them again so they
    // are certainly ahead of the track (signalling is in order)
    this.#applyLists();
    try {
      const publication = await room.localParticipant.publishTrack(this.#mic, {
        source: "microphone",
        name: "microphone",
      });
      if (this.#room !== room) return false;
      // it went out allowed to nobody: now name it for our hearers
      this.#micSid = publication?.trackSid ?? null;
      this.#applyLists();
      // a processor needs the track published, and every publish is a
      // new track: put our gain and noise suppression on (and any change
      // made meanwhile)
      this.#micPublished = true;
      void this.#queueProcessing();
      // a device chosen while it was being asked for (#308)
      if (this.#micDevice !== this.#devices.audioinput) {
        void this.#queueMicSwitch();
      }
      return true;
    } catch (e) {
      console.warn("Couldn't publish the microphone", e);
      this.#set({ error: "unavailable" });
      return false;
    }
  }

  /** A new microphone, processed as they want now. */
  async #createMicrophone(): Promise<MicrophoneLike> {
    const switches = browserSwitches(this.#processing, this.#enhancedFailed);
    const device = this.#devices.audioinput;
    const mic = await this.#deps.createMicrophone(switches, device);
    this.#micSwitches = switches;
    this.#micDevice = device;
    this.#micEffects = NO_EFFECTS;
    this.#micPublished = false;
    return mic;
  }

  /**
   * Bring the microphone in line with `#processing`, after any change
   * already under way: changes never overlap (a restartTrack each could
   * fight over the device), and a change superseded before its turn is
   * skipped, so the latest wins.
   */
  #queueProcessing(): Promise<void> {
    const run = ++this.#processingRun;
    if (this.#mic) this.#set({ micProcessingBusy: true });
    const next = this.#processingQueue
      .then(() =>
        run === this.#processingRun ? this.#syncProcessing() : undefined,
      )
      .catch((e) => console.warn("Couldn't change the microphone", e))
      .finally(() => {
        if (run === this.#processingRun)
          this.#set({ micProcessingBusy: false });
      });
    this.#processingQueue = next;
    return next;
  }

  async #syncProcessing(): Promise<void> {
    const mic = this.#mic;
    if (!mic) return;
    const effects: MicEffects = {
      inputGain: this.#processing.inputGain,
      denoise: this.#processing.enhancedNoiseSuppression,
    };
    // never a moment with no noise suppression: RNNoise goes on before the
    // browser's goes off, and the browser's back on before RNNoise goes
    if (effects.denoise) {
      await this.#syncEffects(mic, effects);
      if (this.#mic === mic) await this.#syncSwitches(mic);
    } else {
      await this.#syncSwitches(mic);
      if (this.#mic === mic) await this.#syncEffects(mic, effects);
    }
  }

  /**
   * Our steps on the microphone (#304, #305): one processor, which needs
   * the track published, so a new microphone gets it after publishing.
   */
  async #syncEffects(mic: MicrophoneLike, effects: MicEffects): Promise<void> {
    if (!this.#micPublished || !mic.setEffects) return;
    if (sameEffects(effects, this.#micEffects)) return;
    const result = await mic.setEffects(effects);
    // a microphone we've let go was replaced by one made with the latest
    if (this.#mic !== mic) return;
    // what was asked, so a failure isn't retried until they ask again
    this.#micEffects = effects;
    if (effects.denoise) this.#setEnhancedFailed(result.failed);
  }

  #setEnhancedFailed(failed: boolean) {
    this.#enhancedFailed = failed;
    if (this.#state.value.enhancedNoiseFailed !== failed) {
      this.#set({ enhancedNoiseFailed: failed });
    }
  }

  /** The browser's switches on the microphone. */
  async #syncSwitches(mic: MicrophoneLike): Promise<void> {
    const switches = browserSwitches(this.#processing, this.#enhancedFailed);
    let applied = mic.appliedProcessing?.() ?? null;
    if (mic.setProcessing && !sameProcessing(switches, this.#micSwitches)) {
      this.#micSwitches = switches;
      try {
        applied = await mic.setProcessing(switches);
      } catch (e) {
        console.warn("Couldn't change the microphone's processing", e);
        applied = mic.appliedProcessing?.() ?? null;
      }
      // a restarted track takes the old one's mute, but a press or release
      // during the restart must still win: match the wish again (#303)
      if (this.#mic === mic) await this.#syncMic();
    }
    // a microphone we've let go (left, rejoined) was replaced by one made
    // with the latest settings
    if (this.#mic !== mic) return;
    this.#setApplied(applied);
  }

  /** Show what the browser applies, keeping the state if it's the same. */
  #setApplied(applied: AppliedProcessing | null) {
    const current = this.#state.value.micProcessing;
    const same =
      applied && current
        ? PROCESSING_KEYS.every((key) => applied[key] === current[key])
        : applied === current;
    if (!same) this.#set({ micProcessing: applied });
  }

  /**
   * Move the microphone to the chosen device (#308), in turn with the
   * processing changes: two restarts at once could fight over the device.
   */
  #queueMicSwitch(): Promise<boolean> {
    const run = this.#processingQueue.then(() => this.#switchMic());
    this.#processingQueue = run.then(
      () => {},
      () => {},
    );
    return run.catch((e) => {
      console.warn("Couldn't switch the microphone", e);
      return false;
    });
  }

  async #switchMic(): Promise<boolean> {
    const mic = this.#mic;
    const device = this.#devices.audioinput;
    if (!mic?.restartTrack || device === this.#micDevice) return true;
    const before = this.#micDevice;
    // the full set of constraints: a restart replaces them all, and the
    // processing must stay as it is
    const switches =
      this.#micSwitches ??
      browserSwitches(this.#processing, this.#enhancedFailed);
    let ok = true;
    try {
      await mic.restartTrack(micCapture(switches, device, true));
      this.#micDevice = device;
    } catch (e) {
      console.warn("Couldn't switch the microphone", e);
      ok = false;
      // LiveKit let go of the old capture first: take it up again
      try {
        await mic.restartTrack(micCapture(switches, before));
      } catch (again) {
        console.warn("Couldn't get the microphone back", again);
      }
    }
    if (this.#mic === mic) {
      // a restarted track keeps its mute, but a push-to-talk press or
      // release meanwhile must win: match the wish again (#303)
      await this.#syncMic();
      this.#setApplied(mic.appliedProcessing?.() ?? null);
    }
    return ok;
  }

  /** restartTrack options for the camera on `device`. */
  async #cameraCapture(device: string | undefined): Promise<object> {
    return (
      (await this.#deps.cameraCapture?.(device)) ??
      (device ? { deviceId: { exact: device } } : {})
    );
  }

  /**
   * Move the camera to the chosen device (#308). A camera being published,
   * or paused, takes it when that's done.
   */
  async #switchCamera(): Promise<boolean> {
    const camera = this.#camera;
    const device = this.#devices.videoinput;
    if (!camera?.restartTrack || this.#cameraBusy || this.#cameraPaused) {
      return true;
    }
    if (device === this.#cameraDevice) return true;
    const before = this.#cameraDevice;
    try {
      await camera.restartTrack(await this.#cameraCapture(device));
      this.#cameraDevice = device;
      return true;
    } catch (e) {
      console.warn("Couldn't switch the camera", e);
      try {
        await camera.restartTrack(await this.#cameraCapture(before));
      } catch (again) {
        console.warn("Couldn't get the camera back", again);
      }
      return false;
    }
  }

  /** Play remote voices through the chosen speakers (#308). */
  async #applyOutput(): Promise<boolean> {
    const room = this.#room;
    if (!room?.switchActiveDevice || this.#state.value.status !== "on") {
      return true;
    }
    try {
      await room.switchActiveDevice(
        "audiooutput",
        this.#devices.audiooutput ?? "default",
      );
      return true;
    } catch (e) {
      console.warn("Couldn't switch the speakers", e);
      return false;
    }
  }

  /**
   * Publish or unpublish our camera to match what they want and what the
   * game allows (`canPublishVideo`). The server takes the camera out of our
   * grant whenever it isn't allowed, so this is the polite half: it stops
   * the camera itself rather than have LiveKit cut it off.
   */
  async #syncCamera(): Promise<void> {
    const room = this.#room;
    const allowed =
      !!this.#voice?.canPublishVideo &&
      !!this.#joinedAs?.canPublish &&
      this.#state.value.status === "on";
    this.#set({ canPublishVideo: !!this.#voice?.canPublishVideo });
    if (!room || !this.#wantCamera || !allowed) {
      if (this.#camera) await this.#stopCamera();
      return;
    }
    if (this.#camera || this.#cameraBusy || !this.#deps.createCamera) return;
    this.#cameraBusy = true;
    const generation = this.#generation;
    let camera: CameraLike | null = null;
    try {
      const device = this.#devices.videoinput;
      try {
        camera = await this.#deps.createCamera(device);
        this.#cameraDevice = device;
      } catch (e) {
        console.warn("No camera", e);
        this.#wantCamera = false;
        this.#set({ cameraWanted: false, cameraError: "camera_denied" });
        return;
      }
      if (generation !== this.#generation || this.#room !== room) {
        camera.stop();
        return;
      }
      this.#camera = camera;
      // permissions first: the camera goes out allowed to nobody
      this.#cameraSid = null;
      this.#applyLists();
      const options = (await this.#deps.cameraOptions?.()) ?? {};
      if (this.#camera !== camera) return;
      const publication = await room.localParticipant.publishTrack(camera, {
        ...options,
        source: "camera",
        name: "camera",
      });
      if (this.#camera !== camera) return;
      this.#cameraSid = publication?.trackSid ?? null;
      this.#cameraRetries = 0;
      this.#applyLists();
      this.#set({
        cameraOn: true,
        cameraError: null,
        videos: { ...this.#state.value.videos, [this.#ownIdentity()]: camera },
      });
    } catch (e) {
      console.warn("Couldn't publish the camera", e);
      if (this.#camera === camera) {
        this.#camera = null;
        camera?.stop();
      }
      this.#set({ cameraError: "camera_unavailable" });
      this.#retryCameraLater(generation);
    } finally {
      this.#cameraBusy = false;
    }
    // they turned it off, or night fell, while it was starting
    const still =
      this.#wantCamera && !!this.#voice?.canPublishVideo && this.#room === room;
    if (this.#camera && !still) await this.#stopCamera();
    // or chose another camera (#308), or paused it for the setup's preview
    else if (this.#camera && this.#cameraPaused) await this.#camera.mute();
    else if (this.#camera) await this.#switchCamera();
  }

  /**
   * LiveKit refused the camera: most likely the view saying we may publish
   * it arrived before the server's grant reached LiveKit. Try again a few
   * times, a second apart, while it's still wanted and allowed.
   */
  #retryCameraLater(generation: number) {
    if (this.#cameraRetries >= MAX_CAMERA_RETRIES) return;
    this.#cameraRetries++;
    this.#clearCameraRetry();
    this.#cameraTimer = setTimeout(() => {
      this.#cameraTimer = null;
      if (generation !== this.#generation) return;
      void this.#syncCamera();
    }, CAMERA_RETRY_MS);
  }

  #clearCameraRetry() {
    if (this.#cameraTimer !== null) clearTimeout(this.#cameraTimer);
    this.#cameraTimer = null;
  }

  /** Unpublish and stop our camera. */
  async #stopCamera(): Promise<void> {
    const camera = this.#camera;
    const room = this.#room;
    this.#camera = null;
    this.#cameraSid = null;
    if (!camera) return;
    const videos = { ...this.#state.value.videos };
    delete videos[this.#ownIdentity()];
    this.#set({ cameraOn: false, videos });
    this.#applyLists();
    try {
      await room?.localParticipant.unpublishTrack(camera, true);
    } catch (e) {
      console.warn("Couldn't unpublish the camera", e);
    }
    camera.stop();
  }

  #ownIdentity() {
    return this.#joinedAs?.identity ?? "";
  }

  #setMicMuted(identity: string, muted: boolean) {
    const list = this.#state.value.mutedMics;
    if (list.includes(identity) === muted) return;
    this.#set({
      mutedMics: muted
        ? [...list, identity]
        : list.filter((id) => id !== identity),
    });
  }

  /**
   * Tell LiveKit who may take which of our tracks (hearers our microphone,
   * viewers our camera), and (un)subscribe whom we hear and see.
   */
  #applyLists() {
    const room = this.#room;
    const voice = this.#voice;
    if (!room || !voice) return;
    this.#appliedKey = voiceKey(voice);
    room.localParticipant.setTrackSubscriptionPermissions(
      false,
      trackPermissions(voice, {
        microphone: this.#micSid,
        camera: this.#cameraSid,
      }),
    );
    for (const participant of room.remoteParticipants.values()) {
      this.#subscribe(participant);
    }
    this.#filterSpeaking();
    this.#filterVideos();
    this.#filterMutedMics();
  }

  #subscribe(participant: ParticipantLike) {
    const hear = this.#mayHear(participant.identity);
    const see = this.#maySee(participant.identity);
    for (const publication of participant.trackPublications.values()) {
      if (publication.kind === "audio") publication.setSubscribed(hear);
      else if (isCamera(publication)) {
        if (see) this.#setQuality(participant.identity, publication);
        publication.setSubscribed(see);
      }
    }
  }

  #mayHear(identity: string) {
    return !!this.#voice?.hearing.includes(identity);
  }

  #maySee(identity: string) {
    return !!this.#voice?.seeing.includes(identity);
  }

  /** Drop cameras we may no longer see, without waiting for LiveKit. */
  #filterVideos() {
    const me = this.#ownIdentity();
    const videos = this.#state.value.videos;
    const kept = Object.fromEntries(
      Object.entries(videos).filter(([id]) => id === me || this.#maySee(id)),
    );
    if (Object.keys(kept).length !== Object.keys(videos).length) {
      this.#set({ videos: kept });
    }
  }

  /** Drop the mic-off flags of people we may no longer hear (#303). */
  #filterMutedMics() {
    const list = this.#state.value.mutedMics;
    const kept = list.filter((id) => this.#mayHear(id));
    if (kept.length !== list.length) this.#set({ mutedMics: kept });
  }

  #applyDeafened() {
    for (const id of this.#audio.keys()) this.#applyGain(id);
  }

  /**
   * The gain someone's microphone plays at for us: 0 while deafened (deafen
   * always wins), else their volume (#306): up to 2 with web audio, else
   * up to 1.
   */
  #gainFor(identity: string): number {
    if (this.#deafened) return 0;
    const max = this.#webAudio() ? 2 : 1;
    return Math.min(max, Math.max(0, this.#volumes.get(identity) ?? 1));
  }

  #webAudio(): boolean {
    return this.#deps.webAudio?.() ?? false;
  }

  /** Play someone's microphone at their current gain. */
  #applyGain(identity: string) {
    const held = this.#audio.get(identity);
    if (!held) return;
    this.#setGain(held, this.#gainFor(identity));
    this.#playOrHold(identity);
  }

  #setGain(
    held: { track: RemoteAudioTrackLike; element: HTMLMediaElement | null },
    gain: number,
  ) {
    held.track.setVolume(gain);
    // without web audio the element plays: muting it is the sure silence
    // (iOS ignores an element's volume). With web audio LiveKit keeps the
    // elements muted and plays through the graph: never unmute them.
    if (held.element && !this.#webAudio()) held.element.muted = gain === 0;
  }

  /**
   * Attach a received microphone once it is audible. One we receive at
   * gain 0 (deafened, or muted for us) stays unattached: with web audio a
   * new track's gain node starts at 1 and only glides down to its volume,
   * which would let a moment of a muted person through.
   */
  #playOrHold(identity: string) {
    const held = this.#audio.get(identity);
    if (!held || held.element || this.#gainFor(identity) === 0) return;
    held.element = held.track.attach();
    (this.#deps.audioContainer?.() ?? document.body).appendChild(held.element);
  }

  /** Stop playing someone's microphone. */
  #dropAudio(identity: string) {
    const held = this.#audio.get(identity);
    if (!held) return;
    this.#audio.delete(identity);
    for (const element of held.track.detach()) element.remove();
    held.element?.remove();
  }

  /** Shown speaking: ourselves, and people we may hear and do hear. */
  #showSpeaking(identity: string) {
    return (
      identity === this.#joinedAs?.identity ||
      (this.#mayHear(identity) && this.#receiving.has(identity))
    );
  }

  /**
   * Who to show speaking, from LiveKit's last report: it only reports
   * changes, so someone already talking when we start receiving them shows
   * up here, not in the next report. Runs on every report, every change of
   * lists and every microphone track we start or stop receiving; sets
   * nothing when the result is the same (#189).
   */
  #filterSpeaking() {
    const speaking = this.#roomSpeakers.filter((id) => this.#showSpeaking(id));
    if (sameList(speaking, this.#state.value.speaking)) return;
    this.#set({ speaking });
  }

  #listen(room: RoomLike, generation: number) {
    const live = () => generation === this.#generation && this.#room === room;
    room.on(EVENTS.ParticipantConnected, (p: ParticipantLike) => {
      if (live()) this.#subscribe(p);
    });
    room.on(
      EVENTS.TrackPublished,
      (publication: PublicationLike, p: ParticipantLike) => {
        if (!live()) return;
        if (publication.kind === "audio") {
          publication.setSubscribed(this.#mayHear(p.identity));
        } else if (isCamera(publication)) {
          const see = this.#maySee(p.identity);
          if (see) this.#setQuality(p.identity, publication);
          publication.setSubscribed(see);
        }
      },
    );
    room.on(
      EVENTS.TrackSubscribed,
      (
        track: MediaTrackLike,
        publication: PublicationLike,
        p: ParticipantLike,
      ) => {
        if (!live()) return;
        if (isCamera(publication)) {
          if (!this.#maySee(p.identity)) {
            publication.setSubscribed(false);
            return;
          }
          // the UI attaches it where it shows that person
          this.#set({
            videos: { ...this.#state.value.videos, [p.identity]: track },
          });
          return;
        }
        if (publication.kind !== "audio") return;
        if (!this.#mayHear(p.identity)) {
          publication.setSubscribed(false);
          return;
        }
        this.#setMicMuted(p.identity, !!publication.isMuted);
        this.#receiving.add(p.identity);
        this.#filterSpeaking();
        // every subscription (the first, after a place change, after a
        // rejoin) plays at the viewer's volume for them (#306), deafen
        // included
        const audioTrack = track as RemoteAudioTrackLike;
        if (this.#audio.get(p.identity)?.track !== audioTrack) {
          this.#dropAudio(p.identity);
          this.#audio.set(p.identity, { track: audioTrack, element: null });
        }
        this.#applyGain(p.identity);
      },
    );
    room.on(
      EVENTS.TrackUnsubscribed,
      (
        track: MediaTrackLike,
        publication?: PublicationLike,
        p?: ParticipantLike,
      ) => {
        if (publication && isCamera(publication)) {
          track.detach();
          const videos = { ...this.#state.value.videos };
          if (p && videos[p.identity] === track) {
            delete videos[p.identity];
            if (live()) this.#set({ videos });
          }
          return;
        }
        if (p && this.#audio.get(p.identity)?.track === track) {
          this.#dropAudio(p.identity);
        } else {
          for (const element of track.detach()) element.remove();
        }
        if (p) this.#receiving.delete(p.identity);
        // their mic-off flag stays as last known while they're still in
        // `hearing` (#303): at night a player pulled into a storyteller's
        // chat stays in our lists (#164), and clearing the flag would show
        // that they left. #filterMutedMics drops it when they leave the
        // lists; TrackSubscribed sets it again when they come back.
        if (p && live()) this.#filterSpeaking();
      },
    );
    for (const [event, muted] of [
      [EVENTS.TrackMuted, true],
      [EVENTS.TrackUnmuted, false],
    ] as const) {
      room.on(event, (publication: PublicationLike, p?: ParticipantLike) => {
        if (!live() || !p || publication.kind !== "audio") return;
        if (p.identity === this.#ownIdentity()) return;
        // only for microphones we receive: a toggle by someone we don't
        // (away with a storyteller, #164) leaves the last known flag (#303)
        if (!this.#mayHear(p.identity) || !this.#receiving.has(p.identity)) {
          return;
        }
        this.#setMicMuted(p.identity, muted);
      });
    }
    room.on(
      EVENTS.ActiveSpeakersChanged,
      (speakers: { identity: string }[]) => {
        if (!live()) return;
        // LiveKit reports speakers in the whole room: show only those we
        // hear (and ourselves)
        this.#roomSpeakers = speakers.map((s) => s.identity);
        this.#filterSpeaking();
      },
    );
    // the server took the camera away (its grant): LiveKit unpublished it
    room.on(
      EVENTS.LocalTrackUnpublished,
      (publication: { track?: unknown; trackSid?: string }) => {
        if (!live() || !this.#camera) return;
        if (
          publication.track !== this.#camera &&
          publication.trackSid !== this.#cameraSid
        ) {
          return;
        }
        const camera = this.#camera;
        this.#camera = null;
        this.#cameraSid = null;
        camera.stop();
        const videos = { ...this.#state.value.videos };
        delete videos[this.#ownIdentity()];
        this.#set({ cameraOn: false, videos });
        this.#applyLists();
        void this.#syncCamera();
      },
    );
    room.on(EVENTS.Reconnecting, () => {
      if (!live()) return;
      // a fully re-joined participant allows everyone until we resend the
      // list: say and show nothing until then
      void this.#mic?.mute();
      void this.#camera?.mute();
      this.#roomSpeakers = [];
      this.#set({ status: "reconnecting", speaking: [], talking: false });
    });
    room.on(EVENTS.Reconnected, () => {
      if (!live()) return;
      this.#applyLists();
      // deafening, unmuting or push to talk while reconnecting only noted
      // the wish: the allow list is out again, so follow it now
      this.#set({ status: "on" });
      void this.#syncMic();
      if (!this.#cameraPaused) void this.#camera?.unmute();
    });
    room.on(EVENTS.Disconnected, (reason?: number) => {
      if (!live()) return;
      this.#teardown();
      if (reason === DISCONNECT.CLIENT_INITIATED) return;
      if (reason === DISCONNECT.DUPLICATE_IDENTITY) {
        // this account joined voice in another tab or device
        this.leave();
        this.#set({ error: "joined_elsewhere" });
        return;
      }
      if (reason === DISCONNECT.PARTICIPANT_REMOVED) {
        // the server removed us. A view saying why may already be here (or
        // follow): a spectator who moved rejoins with a new id, a role
        // change ends voice. Otherwise (signed out, gone too long) stop.
        this.#roomSpeakers = [];
        this.#set({ status: "reconnecting", speaking: [] });
        if (this.#voice) this.update(this.#voice);
        if (this.#joining || !this.#wanted) return;
        this.#clearRetry();
        this.#retryTimer = setTimeout(() => {
          this.#retryTimer = null;
          if (!this.#wanted || this.#joining || this.#room) return;
          this.leave();
          this.#set({ error: "removed" });
        }, REMOVED_WAIT_MS);
        return;
      }
      // LiveKit gave up: join again
      this.#retryLater("disconnected");
    });
  }

  /** Try joining again later, keeping the microphone. */
  #retryLater(error: string) {
    if (!this.#wanted) return;
    if (this.#rejoins >= MAX_REJOINS) {
      this.leave();
      this.#set({ error });
      return;
    }
    const delay = (this.#deps.retryDelayMs ?? defaultDelay)(this.#rejoins);
    this.#rejoins++;
    this.#roomSpeakers = [];
    this.#set({ status: "reconnecting", speaking: [] });
    this.#clearRetry();
    this.#retryTimer = setTimeout(() => {
      this.#retryTimer = null;
      if (this.#wanted) void this.#join();
    }, delay);
  }

  #clearRetry() {
    if (this.#retryTimer !== null) clearTimeout(this.#retryTimer);
    this.#retryTimer = null;
  }

  /**
   * Drop the room and the microphone (LiveKit stops a published track when
   * it leaves the room; a rejoin asks for a new one, which browsers that
   * already allowed it don't prompt for).
   */
  #teardown() {
    const room = this.#room;
    this.#room = null;
    this.#joinedAs = null;
    this.#appliedKey = null;
    this.#clearCameraRetry();
    this.#mic?.stop();
    this.#mic = null;
    this.#micSid = null;
    this.#micSwitches = null;
    this.#micPublished = false;
    this.#set({
      micProcessing: null,
      micProcessingBusy: false,
      talking: false,
    });
    this.#camera?.stop();
    this.#camera = null;
    this.#cameraSid = null;
    for (const id of [...this.#audio.keys()]) this.#dropAudio(id);
    this.#receiving.clear();
    this.#roomSpeakers = [];
    const { cameraOn, videos, mutedMics } = this.#state.value;
    if (cameraOn || Object.keys(videos).length || mutedMics.length) {
      this.#set({ cameraOn: false, videos: {}, mutedMics: [] });
    }
    if (room) {
      room.removeAllListeners();
      void room.disconnect().catch(() => {});
    }
  }
}
