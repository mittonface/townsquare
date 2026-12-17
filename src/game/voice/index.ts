/**
 * The app's voice chat: one VoiceClient (voiceClient.ts) bound to the game
 * client and the live session. main.js calls `configureVoice()` once;
 * components call `useVoice()`.
 *
 * Voice is offered only in a live game whose server has voice
 * (`session.state.voice`). Leaving the game, or the game ending, leaves
 * voice. livekit-client is loaded on first use, so the offline grimoire
 * never downloads it.
 */
import { computed, shallowRef, watch, type ComputedRef, type Ref } from "vue";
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

export interface Voice {
  /** Voice can be used now: a live, connected game whose server has voice. */
  readonly available: ComputedRef<boolean>;
  readonly state: Readonly<Ref<VoiceState>>;
  /** Identities speaking now that we may hear (and ourselves). */
  readonly speaking: ComputedRef<ReadonlySet<string>>;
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
  // a different session, or back to the offline grimoire: leave voice
  const stopSession = watch(
    () => [session.state.value.mode, session.state.value.sessionId] as const,
    ([mode], [oldMode, oldId]) => {
      if (mode !== oldMode || session.state.value.sessionId !== oldId) {
        client.leave();
      }
    },
  );
  const speaking = computed(() => new Set(client.state.value.speaking));
  return {
    available,
    state: client.state,
    speaking,
    join: () => client.join(),
    leave: () => client.leave(),
    setMuted: (muted) => client.setMuted(muted),
    setDeafened: (deafened) => client.setDeafened(deafened),
    stop() {
      stopView();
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
