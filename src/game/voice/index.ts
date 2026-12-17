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
 * After voice stops for a reason the person must see (a role change, being
 * removed, joining elsewhere) it stays off until they rejoin (`join()`).
 * Leaving the game, or the game ending, leaves voice. livekit-client is
 * loaded on first use, so the offline grimoire never downloads it.
 */
import {
  computed,
  ref,
  shallowRef,
  watch,
  type ComputedRef,
  type Ref,
} from "vue";
import type { GameClient } from "../client.ts";
import type { Session } from "../session.ts";
import {
  VoiceClient,
  type MicrophoneLike,
  type RoomLike,
  type VoiceDeps,
  type VoiceState,
} from "./voiceClient.ts";

export {
  VoiceClient,
  type VoiceDeps,
  type VoiceState,
  type VoiceStatus,
} from "./voiceClient.ts";

/** LiveKit's browser SDK, loaded on demand. */
const livekit = () => import("livekit-client");

/** The real LiveKit room and microphone. */
export const livekitDeps: Pick<VoiceDeps, "createRoom" | "createMicrophone"> = {
  async createRoom() {
    const { Room } = await livekit();
    // audio only: no adaptive video, and published tracks are stopped
    // when we leave
    return new Room({
      adaptiveStream: false,
      dynacast: false,
      stopLocalTrackOnUnpublish: true,
    }) as unknown as RoomLike;
  },
  async createMicrophone() {
    const { createLocalAudioTrack } = await livekit();
    return (await createLocalAudioTrack({
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    })) as unknown as MicrophoneLike;
  },
};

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
  readonly state: Readonly<Ref<VoiceState>>;
  /** Identities speaking now that we may hear (and ourselves). */
  readonly speaking: ComputedRef<ReadonlySet<string>>;
  /** Join (or rejoin, after voice stopped) now: call it from a click. */
  join(): Promise<void>;
  leave(): void;
  setMuted(muted: boolean): Promise<void>;
  /** Silence everyone else for you only (and mute your mic), or undo it. */
  setDeafened(deafened: boolean): Promise<void>;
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
): Voice & { stop(): void } {
  const client = new VoiceClient({
    token: () => session.voiceToken(),
    ...livekitDeps,
    ...deps,
  });
  const available = computed(() => {
    const s = session.state.value;
    return s.mode === "remote" && s.connected && s.voice;
  });
  const stopView = watch(
    () => game.view.value.voice,
    (voice) => client.update(voice),
    { immediate: true },
  );

  // joining the game joins voice: once per session, at the first gesture
  const armed = ref(true);
  let stopWaiting: (() => void) | null = null;
  const unwait = () => {
    stopWaiting?.();
    stopWaiting = null;
  };
  const ready = () =>
    armed.value &&
    available.value &&
    game.view.value.voice !== null &&
    client.state.value.status === "off";
  const start = () => {
    armed.value = false;
    unwait();
    void client.join();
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
    () => [available.value, game.view.value.voice !== null] as const,
    autoJoin,
    { immediate: true },
  );
  const waiting = computed(() => armed.value && available.value);

  // a different session, or back to the offline grimoire: leave voice, and
  // join again with the next game
  const stopSession = watch(
    () => [session.state.value.mode, session.state.value.sessionId] as const,
    ([mode], [oldMode, oldId]) => {
      if (mode !== oldMode || session.state.value.sessionId !== oldId) {
        client.leave();
        armed.value = true;
        autoJoin();
      }
    },
  );
  const speaking = computed(() => new Set(client.state.value.speaking));
  return {
    available,
    state: client.state,
    waiting,
    speaking,
    join: () => {
      armed.value = false;
      unwait();
      return client.join();
    },
    leave: () => client.leave(),
    setMuted: (muted) => client.setMuted(muted),
    setDeafened: (deafened) => client.setDeafened(deafened),
    stop() {
      stopView();
      stopAuto();
      unwait();
      stopSession();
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
}));

const appVoice: Voice = {
  available: computed(() => current.value?.available.value ?? false),
  waiting: computed(() => current.value?.waiting.value ?? false),
  state: computed(() => current.value?.state.value ?? OFF_STATE.value),
  speaking: computed(() => current.value?.speaking.value ?? new Set()),
  join: () => current.value?.join() ?? Promise.resolve(),
  leave: () => current.value?.leave(),
  setMuted: (muted) => current.value?.setMuted(muted) ?? Promise.resolve(),
  setDeafened: (d) => current.value?.setDeafened(d) ?? Promise.resolve(),
};

/** The app's voice chat. Safe anywhere; off until `configureVoice()`. */
export function useVoice(): Voice {
  return appVoice;
}
