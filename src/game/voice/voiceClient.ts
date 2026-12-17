/**
 * Voice chat in a live game (#38, ADR 0001 section 6): one LiveKit room per
 * session, privacy enforced by each speaker's own track permissions.
 *
 * The server's view tells us, in `view.voice` (engine/voice.ts):
 * - `hearers`: who may hear us. We pass exactly them to
 *   `setTrackSubscriptionPermissions(false, …)` after connecting and before
 *   publishing, and again after every view, so LiveKit refuses anyone else.
 * - `hearing`: whom we should hear. We connect with `autoSubscribe: false`
 *   and subscribe to those speakers' microphones only, unsubscribing the
 *   moment someone leaves the list.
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

// ------------------------------------------- the parts of LiveKit we use

/** livekit-client's RoomEvent values we listen to. */
export const EVENTS = {
  ParticipantConnected: "participantConnected",
  TrackPublished: "trackPublished",
  TrackSubscribed: "trackSubscribed",
  TrackUnsubscribed: "trackUnsubscribed",
  ActiveSpeakersChanged: "activeSpeakersChanged",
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
  setSubscribed(subscribed: boolean): void;
}

export interface ParticipantLike {
  readonly identity: string;
  readonly trackPublications: Map<string, PublicationLike>;
}

export interface MediaTrackLike {
  attach(): HTMLMediaElement;
  detach(): HTMLMediaElement[];
}

export interface MicrophoneLike {
  readonly isMuted: boolean;
  mute(): Promise<unknown>;
  unmute(): Promise<unknown>;
  stop(): void;
}

export interface RoomLike {
  readonly remoteParticipants: Map<string, ParticipantLike>;
  readonly localParticipant: {
    setTrackSubscriptionPermissions(
      allParticipantsAllowed: boolean,
      permissions: { participantIdentity: string; allowAll: boolean }[],
    ): void;
    publishTrack(track: MicrophoneLike, options: object): Promise<unknown>;
  };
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
  /** The microphone, asking the browser's permission. */
  createMicrophone(): Promise<MicrophoneLike>;
  /** Where to put the <audio> elements of the speakers we hear. */
  audioContainer?: () => HTMLElement;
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
}

const OFF: VoiceState = Object.freeze({
  status: "off",
  muted: true,
  deafened: false,
  canPublish: false,
  speaking: [],
  error: null,
});

/** How many times we rejoin in a row before giving up. */
export const MAX_REJOINS = 5;

const defaultDelay = (attempt: number) => Math.min(30_000, 1000 * 2 ** attempt);

export class VoiceClient {
  readonly state: Readonly<Ref<VoiceState>>;
  readonly #state = shallowRef<VoiceState>(OFF);
  readonly #deps: VoiceDeps;
  /** The latest view.voice. */
  #voice: VoiceView | null = null;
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
  /** Publish a microphone when (re)joining: they have opted to speak. */
  #useMic = false;
  /** They muted themselves (kept across rejoins). */
  #wantMuted = false;
  /** Deafened: remote audio is silenced locally (kept across rejoins). */
  #deafened = false;
  /** Deafening muted a live microphone, which undeafening unmutes again. */
  #mutedByDeafen = false;
  readonly #audio = new Set<HTMLMediaElement>();

  constructor(deps: VoiceDeps) {
    this.#deps = deps;
    this.state = shallowReadonly(this.#state);
  }

  /** The current view's voice lists (call on every view). */
  update(voice: VoiceView | null): void {
    const previous = this.#voice;
    this.#voice = voice;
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
    if (previous !== voice) this.#applyLists();
  }

  /**
   * Join the voice room. Asks for the microphone first if we may speak
   * (the browser prompts the first time). Resolves once connected, or
   * with `state.error` set.
   */
  async join(): Promise<void> {
    if (!this.#voice) return;
    this.#wanted = true;
    this.#rejoins = 0;
    this.#role = this.#voice.canPublish;
    this.#useMic = this.#voice.canPublish;
    // deafened people start with the microphone muted too
    this.#wantMuted = this.#deafened;
    this.#mutedByDeafen = this.#deafened;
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
    this.#state.value = {
      ...OFF,
      deafened: this.#deafened,
      error: this.#state.value.error,
    };
  }

  /** Mute or unmute; unmuting the first time asks for the microphone. */
  async setMuted(muted: boolean): Promise<void> {
    const room = this.#room;
    if (!room || !this.#joinedAs?.canPublish) return;
    this.#wantMuted = muted;
    this.#mutedByDeafen = false;
    if (muted) {
      await this.#mic?.mute();
      this.#set({ muted: true });
      return;
    }
    if (!this.#mic) {
      const generation = this.#generation;
      const ok = await this.#publishMicrophone(room);
      if (!ok || generation !== this.#generation) return;
      this.#useMic = true;
    }
    await this.#mic?.unmute();
    this.#set({ muted: false, error: null });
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
    if (deafened) {
      this.#mutedByDeafen = !this.#wantMuted;
      this.#wantMuted = true;
      if (this.#room) await this.#mic?.mute();
      this.#set({ muted: true });
    } else if (this.#mutedByDeafen) {
      this.#mutedByDeafen = false;
      await this.setMuted(false);
    }
  }

  /** Stop everything; the client can't be used afterwards. */
  dispose(): void {
    this.leave();
  }

  // ---------------------------------------------------------- internals

  #set(patch: Partial<VoiceState>) {
    this.#state.value = { ...this.#state.value, ...patch };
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
      muted: !this.#useMic || this.#wantMuted,
      speaking: [],
      error: null,
    });
    // the microphone first: if it's refused we still join, to listen
    let micError: string | null = null;
    if (this.#useMic) {
      try {
        this.#mic = await this.#deps.createMicrophone();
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

    if (this.#mic && current.canPublish) {
      // a rejoin keeps the person's mute choice
      if (this.#wantMuted) await this.#mic.mute();
      await this.#publishMicrophone(room);
      if (generation !== this.#generation) return;
      this.#set({ muted: this.#mic?.isMuted ?? true });
    } else {
      this.#set({ muted: true });
    }
  }

  /** Publish our microphone (asking for it if needed). */
  async #publishMicrophone(room: RoomLike): Promise<boolean> {
    try {
      this.#mic ??= await this.#deps.createMicrophone();
    } catch (e) {
      console.warn("No microphone", e);
      this.#set({ error: "mic_denied" });
      return false;
    }
    if (this.#room !== room) return false;
    // the permissions went out after connecting; send them again so they
    // are certainly ahead of the track (signalling is in order)
    this.#applyLists();
    try {
      await room.localParticipant.publishTrack(this.#mic, {
        source: "microphone",
        name: "microphone",
      });
      return true;
    } catch (e) {
      console.warn("Couldn't publish the microphone", e);
      this.#set({ error: "unavailable" });
      return false;
    }
  }

  /** Tell LiveKit who may hear us, and (un)subscribe whom we hear. */
  #applyLists() {
    const room = this.#room;
    const voice = this.#voice;
    if (!room || !voice) return;
    room.localParticipant.setTrackSubscriptionPermissions(
      false,
      voice.hearers.map((identity) => ({
        participantIdentity: identity,
        allowAll: true,
      })),
    );
    for (const participant of room.remoteParticipants.values()) {
      this.#subscribe(participant);
    }
    this.#filterSpeaking();
  }

  #subscribe(participant: ParticipantLike) {
    const hear = this.#mayHear(participant.identity);
    for (const publication of participant.trackPublications.values()) {
      if (publication.kind === "audio") publication.setSubscribed(hear);
    }
  }

  #mayHear(identity: string) {
    return !!this.#voice?.hearing.includes(identity);
  }

  #applyDeafened() {
    for (const element of this.#audio) element.muted = this.#deafened;
  }

  #filterSpeaking() {
    const me = this.#joinedAs?.identity;
    const speaking = this.#state.value.speaking.filter(
      (id) => id === me || this.#mayHear(id),
    );
    if (speaking.length !== this.#state.value.speaking.length) {
      this.#set({ speaking });
    }
  }

  #listen(room: RoomLike, generation: number) {
    const live = () => generation === this.#generation && this.#room === room;
    room.on(EVENTS.ParticipantConnected, (p: ParticipantLike) => {
      if (live()) this.#subscribe(p);
    });
    room.on(
      EVENTS.TrackPublished,
      (publication: PublicationLike, p: ParticipantLike) => {
        if (live() && publication.kind === "audio") {
          publication.setSubscribed(this.#mayHear(p.identity));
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
        if (!live() || publication.kind !== "audio") return;
        if (!this.#mayHear(p.identity)) {
          publication.setSubscribed(false);
          return;
        }
        const element = track.attach();
        element.muted = this.#deafened;
        this.#audio.add(element);
        (this.#deps.audioContainer?.() ?? document.body).appendChild(element);
      },
    );
    room.on(EVENTS.TrackUnsubscribed, (track: MediaTrackLike) => {
      for (const element of track.detach()) {
        this.#audio.delete(element);
        element.remove();
      }
    });
    room.on(
      EVENTS.ActiveSpeakersChanged,
      (speakers: { identity: string }[]) => {
        if (!live()) return;
        // LiveKit reports speakers in the whole room: show only those we
        // may hear (and ourselves)
        const me = this.#joinedAs?.identity;
        this.#set({
          speaking: speakers
            .map((s) => s.identity)
            .filter((id) => id === me || this.#mayHear(id)),
        });
      },
    );
    room.on(EVENTS.Reconnecting, () => {
      if (!live()) return;
      // a fully re-joined participant allows everyone until we resend the
      // list: say nothing until then
      void this.#mic?.mute();
      this.#set({ status: "reconnecting", speaking: [] });
    });
    room.on(EVENTS.Reconnected, () => {
      if (!live()) return;
      this.#applyLists();
      if (!this.#wantMuted) void this.#mic?.unmute();
      this.#set({ status: "on" });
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
    this.#mic?.stop();
    this.#mic = null;
    for (const element of this.#audio) element.remove();
    this.#audio.clear();
    if (room) {
      room.removeAllListeners();
      void room.disconnect().catch(() => {});
    }
  }
}
