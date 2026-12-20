/**
 * The app's voice chat: one VoiceClient (voiceClient.ts) bound to the game
 * client and the live session. main.js calls `configureVoice()` once;
 * components call `useVoice()`.
 *
 * Voice is offered only in a live game whose server has voice
 * (`session.state.voice`). Joining the game is joining voice (#125): there
 * is no join button. Browsers only allow the microphone prompt and audio
 * playback after a user gesture, so voice starts at once if the page has
 * had one (the click that hosted or joined the game), or else on the next
 * one (e.g. the click that claims a seat, after opening a share link).
 * The first time someone who may speak joins in this browser, the private
 * microphone and camera setup (#308) shows first, and voice waits for its
 * Join with mic on / Join muted / Skip.
 * After voice stops for a reason the person must see (a role change, being
 * removed, joining elsewhere) it stays off until they rejoin (`join()`).
 * Leaving the game, or the game ending, leaves voice. livekit-client is
 * loaded on first use, so the offline grimoire never downloads it.
 */
import {
  computed,
  readonly,
  ref,
  shallowRef,
  watch,
  type ComputedRef,
  type Ref,
} from "vue";
import type { GameView, VoiceView } from "../../../engine/index.ts";
import type { GameClient } from "../client.ts";
import type { Session } from "../session.ts";
import {
  VoiceClient,
  type CameraLike,
  type MediaTrackLike,
  type MicrophoneLike,
  type RoomLike,
  type VoiceDeps,
  type VoiceState,
} from "./voiceClient.ts";
import {
  normalise,
  readMicProcessing,
  readPushToTalk,
  writeMicProcessing,
  writePushToTalk,
  type MicProcessing,
} from "./audioSettings.ts";
import { withProcessing, type LiveKitMicLike } from "./micProcessing.ts";
import { hasSharedAudioContext, sharedAudioContext } from "./audioContext.ts";
import { useVoiceVolumes, type VolumeTable } from "./volumes.ts";
import {
  DEVICE_KINDS,
  browserMediaDevices,
  deviceConstraint,
  listDevices,
  micCapture,
  readSavedDevices,
  readSetupDone,
  resolveDevice,
  savedDeviceMissing,
  watchDevices,
  writeSavedDevices,
  writeSetupDone,
  type DeviceKind,
  type DeviceLists,
  type InputKind,
  type MediaDevicesLike,
  type SavedDevice,
  type SavedDevices,
} from "./devices.ts";
import { toast } from "../../utils/dialog.ts";

export {
  VoiceClient,
  PTT_RELEASE_MS,
  type MediaTrackLike,
  type VoiceDeps,
  type VoiceState,
  type VoiceStatus,
} from "./voiceClient.ts";
export {
  useVoiceVolumes,
  VOLUME,
  type VoiceVolumes,
  type VolumeTable,
} from "./volumes.ts";

/** LiveKit's browser SDK, loaded on demand. */
const livekit = () => import("livekit-client");

/** The real LiveKit room, microphone and camera. */
export const livekitDeps: Pick<
  VoiceDeps,
  | "createRoom"
  | "createMicrophone"
  | "createCamera"
  | "cameraCapture"
  | "cameraOptions"
  | "webAudio"
> = {
  async createRoom() {
    const { Room } = await livekit();
    // cameras (#129): we take each camera's simulcast layer ourselves
    // (VoiceClient: low for the cards, high in the focus view), not with
    // adaptiveStream, whose visibility check could leave a card on screen
    // paused for good; dynacast stops encoding layers nobody takes.
    // Published tracks are stopped when we leave.
    // Remote audio plays through one web audio context of ours (#306), so
    // each person's volume can go to 200% (a gain node), on iOS too.
    // A muted microphone stays open (LiveKit only disables the track and
    // signals the mute), so push to talk (#303) and unmuting start at
    // once: no new getUserMedia each time, the same published track. The
    // browser's "microphone in use" sign stays on meanwhile.
    const audioContext = sharedAudioContext();
    return new Room({
      adaptiveStream: false,
      dynacast: true,
      stopLocalTrackOnUnpublish: true,
      publishDefaults: { stopMicTrackOnMute: false },
      webAudioMix: audioContext ? { audioContext } : false,
    }) as unknown as RoomLike;
  },
  webAudio: hasSharedAudioContext,
  async createCamera(deviceId) {
    const { createLocalVideoTrack, VideoPresets } = await livekit();
    // the chosen camera (#308) if it's there, else the front one
    return (await createLocalVideoTrack({
      resolution: VideoPresets.h540.resolution,
      ...(deviceId ? deviceConstraint(deviceId) : { facingMode: "user" }),
    })) as unknown as CameraLike;
  },
  async cameraCapture(deviceId) {
    const { VideoPresets } = await livekit();
    return {
      resolution: VideoPresets.h540.resolution,
      ...(deviceId ? deviceConstraint(deviceId, true) : { facingMode: "user" }),
    };
  },
  async cameraOptions() {
    const { VideoPresets } = await livekit();
    // VP8 simulcast: 180p (about 120 kbps at 15 fps) for the cards by the
    // tokens, 360p, and 540p for the focus view
    return {
      videoCodec: "vp8",
      simulcast: true,
      videoEncoding: VideoPresets.h540.encoding,
      videoSimulcastLayers: [VideoPresets.h180, VideoPresets.h360],
    };
  },
  async createMicrophone(processing, deviceId) {
    const { createLocalAudioTrack } = await livekit();
    // as they set it (#304, #305); changed live by setProcessing. On their
    // chosen device (#308), or the default if it's gone.
    const track = await createLocalAudioTrack(micCapture(processing, deviceId));
    return withProcessing(
      track as unknown as LiveKitMicLike,
    ) as unknown as MicrophoneLike;
  },
};

/**
 * Night privacy (#303): at night nobody but a storyteller may see anyone
 * else's microphone status. A player the storyteller pulls into a private
 * chat stops sending us their microphone, and any mic-off icon or speaking
 * ring that changed then would say who is with the storyteller; so at
 * night every other person's mic-off flag and speaking ring is hidden,
 * whoever and wherever they are. Our own stay (`muted`, and our identity
 * in `speaking`). Storytellers see where everyone is anyway, so they keep
 * seeing them. They all come back at dawn.
 */
export function hidesOthersMics(
  view: Pick<GameView, "public" | "me">,
): boolean {
  return view.public.phase.time === "night" && view.me?.kind !== "storyteller";
}

/**
 * The voice state as the UI may show it to the viewer of `view`: the one
 * place others' microphone status is hidden at night (`hidesOthersMics`).
 * Every component reads `useVoice().state` and `.speaking`, which come
 * from here.
 */
export function forViewer(
  state: VoiceState,
  view: Pick<GameView, "public" | "me" | "voice">,
): VoiceState {
  if (!hidesOthersMics(view)) return state;
  const me = view.voice?.identity ?? null;
  const speaking = state.speaking.filter((id) => id === me);
  if (!state.mutedMics.length && speaking.length === state.speaking.length) {
    return state;
  }
  return { ...state, mutedMics: [], speaking };
}

/**
 * `state` and `speaking` for the UI, from the voice client's state and the
 * game's view (`forViewer`).
 */
export function visibleVoice(
  raw: Readonly<Ref<VoiceState>>,
  view: Readonly<Ref<Pick<GameView, "public" | "me" | "voice">>>,
): {
  state: ComputedRef<VoiceState>;
  speaking: ComputedRef<ReadonlySet<string>>;
} {
  const state = computed(() => forViewer(raw.value, view.value));
  const speaking = computed(() => new Set(state.value.speaking));
  return { state, speaking };
}

/**
 * The Wraith's hidden connection (#395) as a listen-only voice view: its
 * own identity, publishing nothing, taking the microphones and cameras of
 * the night chats it listens in on. Null for anyone not listening in.
 */
export function peekVoice(voice: VoiceView | null): VoiceView | null {
  const peek = voice?.peek;
  if (!peek) return null;
  return {
    identity: peek.identity,
    canPublish: false,
    hearers: [],
    hearing: peek.hearing,
    canPublishVideo: false,
    viewers: [],
    seeing: peek.seeing,
    peek: null,
  };
}

/** User gestures, which browsers require before the microphone and audio. */
export interface Gesture {
  /** The page has had a user gesture (sticky activation). */
  happened(): boolean;
  /** Call `fn` on the next gesture; returns a function that stops waiting. */
  next(fn: () => void): () => void;
}

const GESTURE_EVENTS = ["pointerdown", "keydown"] as const;

/** The browser's: `navigator.userActivation`, and the next click or key. */
export const browserGesture: Gesture = {
  happened: () =>
    typeof navigator !== "undefined" &&
    !!navigator.userActivation?.hasBeenActive,
  next(fn) {
    const once = () => {
      stop();
      fn();
    };
    const stop = () => {
      for (const e of GESTURE_EVENTS) {
        window.removeEventListener(e, once, true);
      }
    };
    for (const e of GESTURE_EVENTS) window.addEventListener(e, once, true);
    return stop;
  },
};

export interface Voice {
  /** Voice can be used now: a live, connected game whose server has voice. */
  readonly available: ComputedRef<boolean>;
  /** Voice will start by itself on the next click or key press. */
  readonly waiting: ComputedRef<boolean>;
  /** The voice client's state, as the UI may show it (`forViewer`). */
  readonly state: Readonly<Ref<VoiceState>>;
  /**
   * Identities speaking now that we may hear (and ourselves); at night only
   * ourselves, unless we are a storyteller (`forViewer`).
   */
  readonly speaking: ComputedRef<ReadonlySet<string>>;
  /**
   * Join (or rejoin, after voice stopped) now: call it from a click. Someone
   * who may speak and hasn't done the private setup (#308) gets the setup
   * first (`setupNeeded`), unless `muted` says how to join.
   */
  join(options?: { muted?: boolean }): Promise<void>;
  /**
   * The private microphone and camera setup (#308) should show before voice
   * starts: the first time someone who may speak joins in this browser, or
   * when the device they chose there is gone. Voice waits for
   * `finishSetup`.
   */
  readonly setupNeeded: ComputedRef<boolean>;
  /**
   * The setup is done: remember it, and join voice if it was waiting, with
   * the microphone on ("on") or muted ("muted", "skip").
   */
  finishSetup(choice: "on" | "muted" | "skip"): Promise<void>;
  /** The devices chosen in this browser (#308); a missing kind: default. */
  readonly devices: Readonly<Ref<Readonly<SavedDevices>>>;
  /**
   * Use another device (null: the system default) and save the choice. A
   * live microphone or camera switches in place: the same published track,
   * its mute and push to talk as they were. False if it couldn't be used
   * (the choice isn't saved).
   */
  setDevice(kind: DeviceKind, device: SavedDevice | null): Promise<boolean>;
  /** Our live microphone or camera track, for the setup to preview (#308). */
  liveTrack(kind: InputKind): MediaStreamTrack | null;
  /**
   * Pause our published camera while the setup previews another (#308,
   * iOS, where a second camera stops the first), or resume it.
   */
  setCameraPaused(paused: boolean): Promise<void>;
  leave(): void;
  setMuted(muted: boolean): Promise<void>;
  /** Silence everyone else for you only (and mute your mic), or undo it. */
  setDeafened(deafened: boolean): Promise<void>;
  /**
   * Turn your camera on or off (#129). Remembered for this browser tab, so
   * it survives reloads and reconnects; it shows whenever the game allows.
   */
  setCamera(on: boolean): Promise<void>;
  /** The people the focus view shows large: their cameras at high quality. */
  setFocused(identities: string[]): void;
  /** The cameras to show by identity (yours included while it's on). */
  readonly videos: ComputedRef<Readonly<Record<string, MediaTrackLike>>>;
  /**
   * How they want their microphone processed (#304, #305), saved in this
   * browser. What the browser actually applies is `state.micProcessing`.
   */
  readonly micProcessing: Readonly<Ref<Readonly<MicProcessing>>>;
  /**
   * Save new processing settings and apply them to the live microphone,
   * if any, without leaving voice. Works outside a game too.
   */
  setMicProcessing(processing: MicProcessing): Promise<void>;
  /**
   * Push to talk (#303): the microphone sends only while the push-to-talk
   * key or button is held. Saved in this browser; works outside a game.
   */
  readonly pushToTalk: Readonly<Ref<boolean>>;
  /** Save push to talk on or off, and apply it to voice now. */
  setPushToTalk(on: boolean): Promise<void>;
  /**
   * The push-to-talk key or button is held, or let go (`immediate`: no
   * release tail, for a window losing focus). See VoiceClient.setTalking.
   */
  setTalking(held: boolean, options?: { immediate?: boolean }): Promise<void>;
}

/** The saved microphone processing: one for the app (#304, #305). */
const processing = ref<MicProcessing>(readMicProcessing());

/** Save the microphone processing; voice clients follow it. */
function saveMicProcessing(next: MicProcessing): void {
  processing.value = normalise(next);
  writeMicProcessing(processing.value);
}

/** Push to talk (#303), saved in this browser: one for the app. */
const pushToTalk = ref(readPushToTalk());

function savePushToTalk(on: boolean): void {
  pushToTalk.value = on;
  writePushToTalk(on);
}

/** The devices chosen in the setup (#308), saved in this browser. */
const savedDevices = ref<SavedDevices>(readSavedDevices());

function saveDevice(kind: DeviceKind, device: SavedDevice | null): void {
  const next = { ...savedDevices.value };
  if (device) next[kind] = { id: device.id, label: device.label };
  else delete next[kind];
  savedDevices.value = next;
  writeSavedDevices(next);
}

const DEVICE_NAMES: Record<DeviceKind, string> = {
  audioinput: "microphone",
  videoinput: "camera",
  audiooutput: "speakers",
};

/** Where the camera choice is kept: this tab only (sessionStorage). */
export const CAMERA_KEY = "townsquare.camera";

function rememberedCamera(): boolean {
  try {
    return sessionStorage.getItem(CAMERA_KEY) === "on";
  } catch {
    return false;
  }
}

function rememberCamera(on: boolean): void {
  try {
    if (on) sessionStorage.setItem(CAMERA_KEY, "on");
    else sessionStorage.removeItem(CAMERA_KEY);
  } catch {
    // private mode or storage blocked: just not remembered
  }
}

/**
 * Bind voice to the app's game client and session. Returns a function that
 * unbinds it (tests).
 */
export function createVoice(
  game: GameClient,
  session: Session,
  deps: Partial<VoiceDeps> = {},
  gesture: Gesture = browserGesture,
  volumes: Readonly<Ref<VolumeTable>> = useVoiceVolumes().volumes,
  media: MediaDevicesLike | null = browserMediaDevices(),
): Voice & { stop(): void } {
  const client = new VoiceClient({
    token: () => session.voiceToken(),
    ...livekitDeps,
    processing: processing.value,
    ...deps,
  });
  // a change of the saved processing goes to the live microphone
  let applying = Promise.resolve();
  const stopProcessing = watch(
    processing,
    (next) => {
      applying = client.setMicProcessing(next);
    },
    { flush: "sync" },
  );
  // push to talk as saved, and any change of it (#303)
  let switching = Promise.resolve();
  const stopPushToTalk = watch(
    pushToTalk,
    (on) => {
      switching = client.setPushToTalk(on);
    },
    { immediate: true, flush: "sync" },
  );
  if (rememberedCamera()) void client.setCamera(true);
  // the Wraith listening in (#395): a second, hidden and listen-only
  // connection, joined while the view says so and our own voice is on, left
  // the moment it doesn't. The server mints its token only while the Wraith
  // may listen, and removes it from the room as soon as it may not.
  // created on first use, so nobody else ever has one
  const peekRef = shallowRef<VoiceClient | null>(null);
  const makePeek = () => {
    const made = new VoiceClient({
      token: () => session.voiceToken({ peek: true }),
      ...livekitDeps,
      processing: processing.value,
      ...deps,
    });
    made.setVolumes(volumes.value);
    void made.setDeafened(client.state.value.deafened);
    peekRef.value = made;
    return made;
  };
  const stopPeek = watch(
    () =>
      [
        game.view.value.voice,
        session.state.value.viewingAs,
        client.state.value.status === "on",
      ] as const,
    ([voice, viewingAs, on]) => {
      if (viewingAs) return;
      const hidden = on ? peekVoice(voice) : null;
      const peek = peekRef.value ?? (hidden ? makePeek() : null);
      if (!peek) return;
      peek.update(hidden);
      if (hidden && peek.state.value.status === "off") {
        void peek.join({ muted: true });
      } else if (!hidden && peek.state.value.status !== "off") {
        peek.leave();
      }
    },
    { immediate: true },
  );
  const stopPeekDeafen = watch(
    () => client.state.value.deafened,
    (deafened) => void peekRef.value?.setDeafened(deafened),
  );
  // the viewer's per-person volumes (#306), local only
  const stopVolumes = watch(
    volumes,
    (v) => {
      client.setVolumes(v);
      peekRef.value?.setVolumes(v);
    },
    { immediate: true },
  );
  const available = computed(() => {
    const s = session.state.value;
    return s.mode === "remote" && s.connected && s.voice;
  });
  // while a sandbox game's storyteller views it as a bot (#248), the view's
  // voice is the bot's, which has no voice of its own: ours stays as it was
  const stopView = watch(
    () => [game.view.value.voice, session.state.value.viewingAs] as const,
    ([voice, viewingAs]) => {
      if (!viewingAs) client.update(voice);
    },
    { immediate: true },
  );

  // the devices chosen in the setup (#308), among those plugged in now: one
  // that is gone falls back to the system default, and comes back when it
  // does. Listed once before voice first starts, so the first microphone
  // is already the chosen one.
  const devicesChecked = ref(false);
  /** A device chosen in the setup is gone: the setup shows again. */
  const deviceGone = ref(false);
  /** Kinds on the default because their device is gone (told once). */
  const fallenBack = new Set<DeviceKind>();
  let following: Promise<void> = Promise.resolve();
  const followDevices = (lists: DeviceLists) => {
    following = following
      .then(async () => {
        for (const kind of DEVICE_KINDS) {
          const saved = savedDevices.value[kind];
          const { id, matched } = resolveDevice(saved, lists[kind]);
          const gone = !!saved && matched === "default";
          if (
            gone &&
            !fallenBack.has(kind) &&
            client.state.value.status === "on"
          ) {
            toast(
              `Your ${DEVICE_NAMES[kind]} "${saved.label || saved.id}" isn't connected: using the system default.`,
            );
          }
          if (gone) fallenBack.add(kind);
          else fallenBack.delete(kind);
          if (client.device(kind) !== id) await client.setDevice(kind, id);
        }
      })
      .catch((e) => console.warn("Couldn't follow the devices", e));
    return following;
  };
  const relist = () => listDevices(media).then(followDevices);
  void listDevices(media)
    .then((lists) => {
      deviceGone.value = savedDeviceMissing(savedDevices.value, lists);
      return followDevices(lists);
    })
    .finally(() => {
      devicesChecked.value = true;
    });
  // a device plugged in or out, and once in voice (the browser lists its
  // devices fully once the microphone is allowed)
  const stopDeviceWatch = watchDevices(() => void relist(), media);
  const stopStatus = watch(
    () => client.state.value.status === "on",
    (on) => {
      if (on) void relist();
    },
  );

  // joining the game joins voice: once per session, at the first gesture.
  // Someone who may speak gets the private setup first (#308), the first
  // time in this browser or when their device is gone: voice waits for it.
  const armed = ref(true);
  const setupRequested = ref(false);
  /** Done here, if storage is blocked (private mode) and can't say so. */
  let setupDoneHere = false;
  const needsSetup = () =>
    !!game.view.value.voice?.canPublish &&
    (!(setupDoneHere || readSetupDone()) || deviceGone.value);
  let stopWaiting: (() => void) | null = null;
  const unwait = () => {
    stopWaiting?.();
    stopWaiting = null;
  };
  const ready = () =>
    armed.value &&
    available.value &&
    devicesChecked.value &&
    game.view.value.voice !== null &&
    client.state.value.status === "off";
  const start = () => {
    armed.value = false;
    unwait();
    if (needsSetup()) setupRequested.value = true;
    else void client.join();
  };
  const autoJoin = () => {
    if (!ready()) {
      if (!armed.value || !available.value) unwait();
      return;
    }
    if (gesture.happened()) {
      start();
      return;
    }
    stopWaiting ??= gesture.next(() => {
      stopWaiting = null;
      if (ready()) start();
    });
  };
  const stopAuto = watch(
    () =>
      [
        available.value,
        game.view.value.voice !== null,
        devicesChecked.value,
      ] as const,
    autoJoin,
    { immediate: true },
  );
  const waiting = computed(
    () => armed.value && available.value && !setupRequested.value,
  );
  const setupNeeded = computed(
    () =>
      setupRequested.value && available.value && game.view.value.voice !== null,
  );

  // a different session, or back to the offline grimoire: leave voice, and
  // join again with the next game
  const stopSession = watch(
    () => [session.state.value.mode, session.state.value.sessionId] as const,
    ([mode], [oldMode, oldId]) => {
      if (mode !== oldMode || session.state.value.sessionId !== oldId) {
        client.leave();
        setupRequested.value = false;
        armed.value = true;
        autoJoin();
      }
    },
  );
  // what the UI may show: others' mic status hidden at night (#303)
  const { state, speaking } = visibleVoice(client.state, game.view);
  // the cameras the Wraith watches hidden (#395) with everyone else's
  const videos = computed(() => {
    const peek = peekRef.value;
    return !peek || peek.state.value.status === "off"
      ? client.state.value.videos
      : { ...peek.state.value.videos, ...client.state.value.videos };
  });
  return {
    available,
    state,
    waiting,
    speaking,
    join: (options) => {
      armed.value = false;
      unwait();
      if (!options && needsSetup()) {
        setupRequested.value = true;
        return Promise.resolve();
      }
      return client.join(options);
    },
    setupNeeded,
    async finishSetup(choice) {
      const waited = setupRequested.value;
      setupRequested.value = false;
      setupDoneHere = true;
      writeSetupDone(true);
      deviceGone.value = false;
      if (!waited || !available.value || !game.view.value.voice) return;
      await client.join({ muted: choice !== "on" });
    },
    devices: readonly(savedDevices),
    async setDevice(kind, device) {
      const ok = await client.setDevice(kind, device?.id);
      if (ok) {
        saveDevice(kind, device);
        fallenBack.delete(kind);
      }
      return ok;
    },
    liveTrack: (kind) => client.liveTrack(kind),
    setCameraPaused: (paused) => client.setCameraPaused(paused),
    leave: () => {
      peekRef.value?.leave();
      client.leave();
    },
    setMuted: (muted) => client.setMuted(muted),
    setDeafened: (deafened) => client.setDeafened(deafened),
    setCamera: (on) => {
      rememberCamera(on);
      return client.setCamera(on);
    },
    setFocused: (ids) => client.setFocused(ids),
    videos,
    micProcessing: readonly(processing),
    setMicProcessing: (next) => {
      saveMicProcessing(next);
      return applying;
    },
    pushToTalk: readonly(pushToTalk),
    setPushToTalk: (on) => {
      savePushToTalk(on);
      return switching;
    },
    setTalking: (held, options) => client.setTalking(held, options),
    stop() {
      stopPeek();
      stopPeekDeafen();
      peekRef.value?.dispose();
      stopPushToTalk();
      stopProcessing();
      stopView();
      stopAuto();
      unwait();
      stopSession();
      stopVolumes();
      stopDeviceWatch();
      stopStatus();
      client.dispose();
    },
  };
}

const current = shallowRef<(Voice & { stop(): void }) | null>(null);

/** Set up the app's voice (main.js, once). */
export function configureVoice(game: GameClient, session: Session): Voice {
  current.value?.stop();
  current.value = createVoice(game, session);
  return current.value;
}

const OFF_STATE = computed<VoiceState>(() => ({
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
}));

const appVoice: Voice = {
  available: computed(() => current.value?.available.value ?? false),
  waiting: computed(() => current.value?.waiting.value ?? false),
  state: computed(() => current.value?.state.value ?? OFF_STATE.value),
  speaking: computed(() => current.value?.speaking.value ?? new Set()),
  join: (options) => current.value?.join(options) ?? Promise.resolve(),
  setupNeeded: computed(() => current.value?.setupNeeded.value ?? false),
  finishSetup: (choice) => {
    if (current.value) return current.value.finishSetup(choice);
    writeSetupDone(true);
    return Promise.resolve();
  },
  devices: readonly(savedDevices),
  setDevice: (kind, device) => {
    if (current.value) return current.value.setDevice(kind, device);
    saveDevice(kind, device);
    return Promise.resolve(true);
  },
  liveTrack: (kind) => current.value?.liveTrack(kind) ?? null,
  setCameraPaused: (paused) =>
    current.value?.setCameraPaused(paused) ?? Promise.resolve(),
  leave: () => current.value?.leave(),
  setMuted: (muted) => current.value?.setMuted(muted) ?? Promise.resolve(),
  setDeafened: (d) => current.value?.setDeafened(d) ?? Promise.resolve(),
  setCamera: (on) => current.value?.setCamera(on) ?? Promise.resolve(),
  setFocused: (ids) => current.value?.setFocused(ids),
  videos: computed(() => current.value?.videos.value ?? {}),
  micProcessing: readonly(processing),
  setMicProcessing: (next) =>
    current.value?.setMicProcessing(next) ??
    Promise.resolve(saveMicProcessing(next)),
  pushToTalk: readonly(pushToTalk),
  setPushToTalk: (on) =>
    current.value?.setPushToTalk(on) ?? Promise.resolve(savePushToTalk(on)),
  setTalking: (held, options) =>
    current.value?.setTalking(held, options) ?? Promise.resolve(),
};

/** The app's voice chat. Safe anywhere; off until `configureVoice()`. */
export function useVoice(): Voice {
  return appVoice;
}
