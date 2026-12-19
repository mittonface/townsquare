// The voice client (src/game/voice/voiceClient.ts, #38) against a fake
// LiveKit room: allow lists before publishing, subscribing only to whom we
// may hear, the speaking indicator, the microphone, reconnects and leaving.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { VoiceView } from "../../../engine/index.ts";
import {
  DISCONNECT,
  EVENTS,
  MAX_REJOINS,
  REMOVED_WAIT_MS,
  VoiceClient,
  CAMERA_RETRY_MS,
  VIDEO_QUALITY,
  trackPermissions,
  type MicrophoneLike,
  type RoomLike,
  type TrackPermission,
  type VoiceDeps,
} from "@/game/voice/voiceClient";
import type { VoiceTokenResult } from "@/game/remoteClient";
import { view as viewOf } from "../../../engine/index.ts";
import { as, must, seatedGame } from "../../helpers/game.ts";

type Log = string[];

class FakePublication {
  subscribed: boolean | null = null;
  isMuted = false;
  readonly kind: string;
  readonly source?: string;
  readonly log: Log;
  readonly owner: string;
  constructor(kind: string, log: Log, owner: string, source?: string) {
    this.kind = kind;
    this.log = log;
    this.owner = owner;
    this.source = source;
  }
  setSubscribed(value: boolean) {
    this.subscribed = value;
    const what = this.kind === "video" ? " camera" : "";
    this.log.push(
      `${value ? "subscribe" : "unsubscribe"} ${this.owner}${what}`,
    );
  }
}

class FakeParticipant {
  readonly trackPublications = new Map<string, FakePublication>();
  readonly identity: string;
  constructor(identity: string, log: Log) {
    this.identity = identity;
    this.trackPublications.set(
      `TR_${identity}`,
      new FakePublication("audio", log, identity),
    );
  }
  get audio() {
    return this.trackPublications.get(`TR_${this.identity}`)!;
  }
}

class FakeTrack {
  elements: HTMLMediaElement[] = [];
  /** The playback gain (LiveKit's RemoteAudioTrack.setVolume, #306). */
  volume = 1;
  setVolume(volume: number) {
    this.volume = volume;
  }
  /** Something of it plays: attached, at a gain above 0, not muted. */
  get audible() {
    return (
      this.volume > 0 && this.elements.length > 0 && !this.elements[0].muted
    );
  }
  attach() {
    const el = document.createElement("audio");
    this.elements.push(el);
    return el;
  }
  detach() {
    const out = this.elements;
    this.elements = [];
    return out;
  }
}

class FakeRoom implements RoomLike {
  readonly remoteParticipants = new Map<string, FakeParticipant>();
  readonly listeners = new Map<string, ((...args: unknown[]) => void)[]>();
  connectedWith: { url: string; token: string; options: object } | null = null;
  disconnected = false;
  permissions: string[][] = [];
  trackPermissions: TrackPermission[][] = [];
  published: MicrophoneLike[] = [];
  failConnect = false;
  /** Sources whose publishTrack fails (LiveKit refusing a source). */
  failPublish = new Set<string>();
  readonly localParticipant;
  readonly log: Log;

  constructor(log: Log) {
    this.log = log;
    this.localParticipant = {
      setTrackSubscriptionPermissions: (
        all: boolean,
        list: TrackPermission[],
      ) => {
        expect(all).toBe(false);
        for (const p of list) {
          // per track, always with a list (a missing one means every track)
          expect(p.allowAll).toBe(false);
          expect(Array.isArray(p.allowedTrackSids)).toBe(true);
        }
        const ids = list.map((p) => p.participantIdentity);
        this.permissions.push(ids);
        this.trackPermissions.push(list);
        log.push(`allow [${ids.join(",")}]`);
      },
      publishTrack: async (
        track: MicrophoneLike,
        options: { source?: string },
      ) => {
        if (this.failPublish.has(options.source ?? "")) {
          throw new Error("not allowed");
        }
        this.published.push(track);
        log.push(options.source === "camera" ? "publish camera" : "publish");
        return { trackSid: `TR_own_${options.source}` };
      },
      unpublishTrack: async (track: MicrophoneLike) => {
        this.published = this.published.filter((t) => t !== track);
        log.push("unpublish");
      },
    };
  }

  /** The sids each identity may take, from the latest permissions. */
  allowed(): Record<string, string[]> {
    const last = this.trackPermissions.at(-1) ?? [];
    return Object.fromEntries(
      last.map((p) => [p.participantIdentity, p.allowedTrackSids]),
    );
  }

  /** Someone already in the room when we join. */
  add(identity: string) {
    const p = new FakeParticipant(identity, this.log);
    this.remoteParticipants.set(identity, p);
    return p;
  }

  async connect(url: string, token: string, options: object) {
    this.log.push("connect");
    if (this.failConnect) throw new Error("can't connect");
    this.connectedWith = { url, token, options };
  }
  async disconnect() {
    this.disconnected = true;
    this.log.push("disconnect");
  }
  async startAudio() {}
  on(event: string, listener: (...args: unknown[]) => void) {
    if (!this.listeners.has(event)) this.listeners.set(event, []);
    this.listeners.get(event)!.push(listener);
    return this;
  }
  removeAllListeners() {
    this.listeners.clear();
    return this;
  }
  emit(event: string, ...args: unknown[]) {
    for (const l of this.listeners.get(event) ?? []) l(...args);
  }
}

class FakeMic implements MicrophoneLike {
  isMuted = false;
  stopped = false;
  async mute() {
    this.isMuted = true;
  }
  async unmute() {
    this.isMuted = false;
  }
  stop() {
    this.stopped = true;
  }
}

class FakeCamera extends FakeMic {
  elements: HTMLMediaElement[] = [];
  attach() {
    const el = document.createElement("video");
    this.elements.push(el);
    return el;
  }
  detach() {
    const out = this.elements;
    this.elements = [];
    return out;
  }
}

const player = (over: Partial<VoiceView> = {}): VoiceView => ({
  identity: "p1",
  canPublish: true,
  hearers: ["listener:1", "p2", "st"],
  hearing: ["p2", "st"],
  canPublishVideo: false,
  viewers: [],
  seeing: [],
  ...over,
});

const spectator = (over: Partial<VoiceView> = {}): VoiceView => ({
  identity: "listener:1",
  canPublish: false,
  hearers: [],
  hearing: ["p1", "p2", "st"],
  canPublishVideo: false,
  viewers: [],
  seeing: [],
  ...over,
});

let log: Log;
let rooms: FakeRoom[];
let mics: FakeMic[];
let cameras: FakeCamera[];
let cameraError: Error | null;
let container: HTMLElement;
let tokens: VoiceTokenResult[];
let micError: Error | null;

/**
 * A client whose token() answers like the server: with the identity of the
 * latest view, first giving a spectator without one a new listener id (and
 * sending the view with it).
 */
function setup(initial: VoiceView | null, deps: Partial<VoiceDeps> = {}) {
  let current = initial;
  let assigned = 0;
  const client = new VoiceClient({
    token: vi.fn(async (): Promise<VoiceTokenResult> => {
      log.push("token");
      const queued = tokens.shift();
      if (queued) return queued;
      if (!current) return { ok: false, error: "not_joined" };
      if (current.identity === null) {
        current = { ...current, identity: `listener:new${++assigned}` };
        client.update(current);
      }
      return {
        ok: true,
        url: "ws://lk",
        token: `jwt-${current.identity}`,
        identity: current.identity!,
      };
    }),
    createRoom: () => {
      const room = new FakeRoom(log);
      for (const id of ["p2", "p3", "st"]) room.add(id);
      rooms.push(room);
      return room;
    },
    createMicrophone: async () => {
      log.push("mic");
      if (micError) throw micError;
      const mic = new FakeMic();
      mics.push(mic);
      return mic;
    },
    createCamera: async () => {
      log.push("camera");
      if (cameraError) throw cameraError;
      const camera = new FakeCamera();
      cameras.push(camera);
      return camera;
    },
    cameraOptions: () => ({ simulcast: true }),
    audioContainer: () => container,
    retryDelayMs: () => 1000,
    ...deps,
  });
  client.update(initial);
  return {
    client,
    view(v: VoiceView | null) {
      current = v;
      client.update(v);
    },
  };
}

const room = () => rooms[rooms.length - 1];

beforeEach(() => {
  log = [];
  rooms = [];
  mics = [];
  cameras = [];
  cameraError = null;
  tokens = [];
  micError = null;
  container = document.createElement("div");
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe("joining", () => {
  it("does nothing until asked: no microphone, no token", () => {
    setup(player());
    expect(log).toEqual([]);
  });

  it("asks for the microphone, then connects without auto-subscribing, allows exactly its hearers, then publishes", async () => {
    const { client } = setup(player());
    await client.join();
    expect(log.slice(0, 4)).toEqual([
      "mic",
      "token",
      "connect",
      "allow [listener:1,p2,st]",
    ]);
    // the allow list is in place before the track goes out
    const publishAt = log.indexOf("publish");
    expect(publishAt).toBeGreaterThan(log.indexOf("allow [listener:1,p2,st]"));
    expect(room().connectedWith).toEqual({
      url: "ws://lk",
      token: "jwt-p1",
      options: { autoSubscribe: false },
    });
    expect(room().published).toEqual([mics[0]]);
    expect(client.state.value).toMatchObject({
      status: "on",
      muted: false,
      canPublish: true,
      error: null,
    });
  });

  it("subscribes only to the speakers it may hear", async () => {
    const { client } = setup(player());
    await client.join();
    const r = room();
    expect(r.remoteParticipants.get("p2")!.audio.subscribed).toBe(true);
    expect(r.remoteParticipants.get("st")!.audio.subscribed).toBe(true);
    expect(r.remoteParticipants.get("p3")!.audio.subscribed).toBe(false);
  });

  it("decides each newly published track and each newcomer the same way", async () => {
    const { client } = setup(player());
    await client.join();
    const r = room();
    const late = new FakeParticipant("p3", log);
    r.emit(EVENTS.ParticipantConnected, late);
    expect(late.audio.subscribed).toBe(false);
    const friend = new FakeParticipant("p2", log);
    r.emit(EVENTS.TrackPublished, friend.audio, friend);
    expect(friend.audio.subscribed).toBe(true);
    const video = new FakePublication("video", log, "p2");
    r.emit(EVENTS.TrackPublished, video, friend);
    expect(video.subscribed).toBeNull();
  });

  it("joins a spectator to listen only: no microphone, nobody allowed, nothing published", async () => {
    const { client } = setup(spectator());
    await client.join();
    expect(log).not.toContain("mic");
    expect(room().permissions).toEqual([[]]);
    expect(room().published).toEqual([]);
    expect(room().connectedWith!.token).toBe("jwt-listener:1");
    expect(room().remoteParticipants.get("p3")!.audio.subscribed).toBe(false);
    expect(room().remoteParticipants.get("p2")!.audio.subscribed).toBe(true);
    expect(client.state.value).toMatchObject({
      status: "on",
      canPublish: false,
      muted: true,
    });
  });

  it("still joins to listen when the microphone is refused", async () => {
    micError = new Error("NotAllowedError");
    const { client } = setup(player());
    await client.join();
    expect(room().published).toEqual([]);
    expect(room().permissions.length).toBeGreaterThan(0);
    expect(client.state.value).toMatchObject({
      status: "on",
      muted: true,
      error: "mic_denied",
    });
  });

  it("turns itself off when the server has no voice", async () => {
    tokens.push({ ok: false, error: "voice_disabled" });
    const { client } = setup(player());
    await client.join();
    expect(rooms).toEqual([]);
    expect(mics[0].stopped).toBe(true);
    expect(client.state.value).toMatchObject({
      status: "off",
      error: "voice_disabled",
    });
  });
});

describe("following the view", () => {
  it("sends the new allow list and flips subscriptions when conversations change", async () => {
    const { client, view } = setup(player());
    await client.join();
    const r = room();
    // p1 goes off to whisper with p3
    view(player({ hearers: ["p3"], hearing: ["p3"] }));
    expect(r.permissions.at(-1)).toEqual(["p3"]);
    expect(r.remoteParticipants.get("p2")!.audio.subscribed).toBe(false);
    expect(r.remoteParticipants.get("st")!.audio.subscribed).toBe(false);
    expect(r.remoteParticipants.get("p3")!.audio.subscribed).toBe(true);
    expect(rooms).toHaveLength(1); // no reconnect for a move
  });

  it("refuses a subscription that arrives for someone it may not hear", async () => {
    const { client } = setup(player());
    await client.join();
    const stranger = room().remoteParticipants.get("p3")!;
    const track = new FakeTrack();
    room().emit(EVENTS.TrackSubscribed, track, stranger.audio, stranger);
    expect(stranger.audio.subscribed).toBe(false);
    expect(container.children).toHaveLength(0);
  });

  it("plays the speakers it hears, and stops when they're unsubscribed", async () => {
    const { client } = setup(player());
    await client.join();
    const friend = room().remoteParticipants.get("p2")!;
    const track = new FakeTrack();
    room().emit(EVENTS.TrackSubscribed, track, friend.audio, friend);
    expect(container.querySelectorAll("audio")).toHaveLength(1);
    room().emit(EVENTS.TrackUnsubscribed, track, friend.audio, friend);
    expect(container.querySelectorAll("audio")).toHaveLength(0);
  });

  it("shows as speaking only people it may hear, and itself", async () => {
    const { client, view } = setup(player());
    await client.join();
    for (const id of ["p2", "p3"]) {
      const p = room().remoteParticipants.get(id)!;
      room().emit(EVENTS.TrackSubscribed, new FakeTrack(), p.audio, p);
    }
    room().emit(EVENTS.ActiveSpeakersChanged, [
      { identity: "p2" },
      { identity: "p3" },
      { identity: "p1" },
    ]);
    expect(client.state.value.speaking).toEqual(["p2", "p1"]);
    // p2 is no longer with us: no longer shown
    view(player({ hearers: ["st"], hearing: ["st"] }));
    expect(client.state.value.speaking).toEqual(["p1"]);
  });

  it("never shows as speaking someone in its lists whose microphone it doesn't receive (#164)", async () => {
    // at night p3 is with the storyteller: in our lists, but their allow
    // list leaves us out, so LiveKit never sends their track
    const lists = ["p2", "p3", "st"];
    const { client } = setup(player({ hearers: lists, hearing: lists }));
    await client.join();
    const p2 = room().remoteParticipants.get("p2")!;
    const track = new FakeTrack();
    room().emit(EVENTS.ActiveSpeakersChanged, [
      { identity: "p2" },
      { identity: "p3" },
    ]);
    expect(client.state.value.speaking).toEqual([]);
    // p2 was already talking when their track arrives: shown at once
    room().emit(EVENTS.TrackSubscribed, track, p2.audio, p2);
    expect(client.state.value.speaking).toEqual(["p2"]);
    // p2's track stops: no longer shown either
    room().emit(EVENTS.TrackUnsubscribed, track, p2.audio, p2);
    expect(client.state.value.speaking).toEqual([]);
  });

  it("keeps a mic-off flag while it stops receiving someone still in its lists (#303)", async () => {
    // at night p3 is muted in the town square with us, then the storyteller
    // takes them into a private chat: our lists still name them (#164), but
    // their microphone stops coming
    const lists = ["p2", "p3", "st"];
    const { client, view } = setup(player({ hearers: lists, hearing: lists }));
    await client.join();
    const p3 = room().remoteParticipants.get("p3")!;
    p3.audio.isMuted = true;
    const track = new FakeTrack();
    room().emit(EVENTS.TrackSubscribed, track, p3.audio, p3);
    expect(client.state.value.mutedMics).toEqual(["p3"]);
    const before = client.state.value;
    room().emit(EVENTS.TrackUnsubscribed, track, p3.audio, p3);
    // and they toggle their microphone while away: we don't receive it
    room().emit(EVENTS.TrackUnmuted, p3.audio, p3);
    room().emit(EVENTS.TrackMuted, p3.audio, p3);
    room().emit(EVENTS.TrackUnmuted, p3.audio, p3);
    expect(client.state.value).toBe(before);
    // back with us: the real flag again
    p3.audio.isMuted = false;
    room().emit(EVENTS.TrackSubscribed, new FakeTrack(), p3.audio, p3);
    expect(client.state.value.mutedMics).toEqual([]);
    // muted again, then they leave our lists (by day): the flag goes
    room().emit(EVENTS.TrackMuted, p3.audio, p3);
    expect(client.state.value.mutedMics).toEqual(["p3"]);
    view(player({ hearers: ["p2", "st"], hearing: ["p2", "st"] }));
    expect(client.state.value.mutedMics).toEqual([]);
  });

  it("changes nothing for an observer when the storyteller takes a muted player away at night (#303)", async () => {
    let state = must(seatedGame(), as("st"), {
      type: "setPhase",
      time: "night",
    });
    const { client, view } = setup(viewOf(state, "p1").voice!);
    await client.join();
    const r = room();
    // p2 (muted) and p3 (not) talk in the square with us
    const p2 = r.remoteParticipants.get("p2")!;
    const p3 = r.remoteParticipants.get("p3")!;
    p2.audio.isMuted = true;
    const p2Track = new FakeTrack();
    r.emit(EVENTS.TrackSubscribed, p2Track, p2.audio, p2);
    r.emit(EVENTS.TrackSubscribed, new FakeTrack(), p3.audio, p3);
    r.emit(EVENTS.ActiveSpeakersChanged, [{ identity: "p3" }]);
    const before = client.state.value;
    expect(before.mutedMics).toEqual(["p2"]);
    // the storyteller takes p2 away: our lists don't change (#164)
    state = must(state, as("st"), { type: "startConversation", with: ["p2"] });
    state = must(state, as("p2"), {
      type: "respondToInvite",
      invite: "i6",
      accept: true,
    });
    view(viewOf(state, "p1").voice!);
    // p2's allow list leaves us out: LiveKit stops sending their track,
    // and they unmute to talk to the storyteller
    r.emit(EVENTS.TrackUnsubscribed, p2Track, p2.audio, p2);
    r.emit(EVENTS.TrackUnmuted, p2.audio, p2);
    r.emit(EVENTS.ActiveSpeakersChanged, [
      { identity: "p3" },
      { identity: "p2" },
    ]);
    expect(client.state.value).toBe(before);
  });

  it("a spectator without a listener id gets one with the token", async () => {
    const { client } = setup(spectator({ identity: null }));
    await client.join();
    expect(room().connectedWith!.token).toBe("jwt-listener:new1");
    expect(client.state.value.status).toBe("on");
  });

  it("a spectator who moves rejoins under a new listener id", async () => {
    const { client, view } = setup(spectator());
    await client.join();
    const first = room();
    // moved into a conversation: the old id is retired
    view(spectator({ identity: null, hearing: ["p2"] }));
    await vi.waitFor(() => expect(rooms).toHaveLength(2));
    await vi.waitFor(() => expect(client.state.value.status).toBe("on"));
    expect(first.disconnected).toBe(true);
    expect(room().connectedWith!.token).toBe("jwt-listener:new1");
    expect(room().remoteParticipants.get("p2")!.audio.subscribed).toBe(true);
    expect(room().remoteParticipants.get("st")!.audio.subscribed).toBe(false);
  });

  it("leaves, without rejoining, when a spectator is promoted", async () => {
    const { client, view } = setup(spectator());
    await client.join();
    view(player({ identity: "spec" }));
    expect(room().disconnected).toBe(true);
    expect(client.state.value).toMatchObject({
      status: "off",
      error: "role_changed",
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(rooms).toHaveLength(1);
    // pressing the button again joins as a speaker
    await client.join();
    expect(rooms).toHaveLength(2);
    expect(room().connectedWith!.token).toBe("jwt-spec");
    expect(room().published).toHaveLength(1);
  });

  it("leaves, without rejoining, when a storyteller becomes a spectator", async () => {
    const { client, view } = setup(player({ identity: "st" }));
    await client.join();
    expect(room().published).toHaveLength(1);
    view(spectator({ identity: null }));
    expect(mics[0].stopped).toBe(true);
    expect(client.state.value).toMatchObject({
      status: "off",
      error: "role_changed",
    });
    await new Promise((r) => setTimeout(r, 10));
    expect(rooms).toHaveLength(1);
  });

  it("a removal whose view arrives just after still ends voice for a role change", async () => {
    const { client, view } = setup(player({ identity: "st" }));
    await client.join();
    room().emit(EVENTS.Disconnected, DISCONNECT.PARTICIPANT_REMOVED);
    expect(client.state.value.status).toBe("reconnecting");
    view(spectator({ identity: null }));
    expect(client.state.value).toMatchObject({
      status: "off",
      error: "role_changed",
    });
    expect(rooms).toHaveLength(1);
  });

  it("stops when the server removes it for no reason the view shows (signed out, gone too long)", async () => {
    vi.useFakeTimers();
    const { client } = setup(player());
    await client.join();
    room().emit(EVENTS.Disconnected, DISCONNECT.PARTICIPANT_REMOVED);
    await vi.advanceTimersByTimeAsync(REMOVED_WAIT_MS);
    expect(rooms).toHaveLength(1);
    expect(client.state.value).toMatchObject({
      status: "off",
      error: "removed",
    });
  });

  it("leaves when it is no longer a member", async () => {
    const { client, view } = setup(player());
    await client.join();
    view(null);
    expect(room().disconnected).toBe(true);
    expect(mics[0].stopped).toBe(true);
    expect(client.state.value.status).toBe("off");
  });
});

describe("the microphone", () => {
  it("mutes and unmutes, keeping the track published", async () => {
    const { client } = setup(player());
    await client.join();
    await client.setMuted(true);
    expect(mics[0].isMuted).toBe(true);
    expect(client.state.value.muted).toBe(true);
    await client.setMuted(false);
    expect(mics[0].isMuted).toBe(false);
    expect(room().published).toHaveLength(1);
  });

  it("can't be unmuted by a spectator", async () => {
    const { client } = setup(spectator());
    await client.join();
    await client.setMuted(false);
    expect(log).not.toContain("mic");
    expect(client.state.value.muted).toBe(true);
  });
});

describe("deafening (silencing everyone else, for us only)", () => {
  /** p2 (or `name`) starts sending us their microphone: its track. */
  const hear = (name = "p2") => {
    const friend = room().remoteParticipants.get(name)!;
    const track = new FakeTrack();
    room().emit(EVENTS.TrackSubscribed, track, friend.audio, friend);
    return track;
  };

  for (const webAudio of [true, false]) {
    describe(webAudio ? "with web audio" : "through the elements", () => {
      const deps = { webAudio: () => webAudio };

      it("mutes the microphone and silences what we hear, changing nothing for others", async () => {
        const { client } = setup(player(), deps);
        await client.join();
        const before = hear();
        expect(before.audible).toBe(true);
        const allowed = room().permissions.length;
        await client.setDeafened(true);
        expect(client.state.value.deafened).toBe(true);
        expect(client.state.value.muted).toBe(true);
        expect(mics[0].isMuted).toBe(true);
        expect(before.volume).toBe(0);
        expect(before.audible).toBe(false);
        // without web audio the element plays, so it is muted too (iOS
        // ignores its volume); with it, LiveKit keeps it muted itself
        if (!webAudio) expect(before.elements[0].muted).toBe(true);
        // what others hear of us is the mic's mute only: no new allow lists
        expect(room().permissions).toHaveLength(allowed);
        // and new speakers are silent too: not even attached, so web
        // audio's gain can't start at 1 and glide down
        const st = hear("st");
        expect(st.volume).toBe(0);
        expect(st.elements).toEqual([]);
        expect(container.querySelectorAll("audio")).toHaveLength(1);
      });

      it("restores hearing and the earlier microphone state when undeafened", async () => {
        const { client } = setup(player(), deps);
        await client.join();
        const track = hear();
        await client.setDeafened(true);
        const later = hear("st");
        await client.setDeafened(false);
        expect(track.volume).toBe(1);
        expect(track.audible).toBe(true);
        // the one received while deafened plays now
        expect(later.audible).toBe(true);
        expect(container.querySelectorAll("audio")).toHaveLength(2);
        expect(mics[0].isMuted).toBe(false);
        expect(client.state.value.muted).toBe(false);
      });
    });
  }

  it("lets the microphone be unmuted while deafened, independently", async () => {
    const { client } = setup(player());
    await client.join();
    await client.setDeafened(true);
    await client.setMuted(false);
    expect(mics[0].isMuted).toBe(false);
    expect(client.state.value.deafened).toBe(true);
    await client.setMuted(true);
    expect(client.state.value.deafened).toBe(true);
  });

  it("keeps a microphone that was already muted muted when undeafened", async () => {
    const { client } = setup(player());
    await client.join();
    await client.setMuted(true);
    await client.setDeafened(true);
    await client.setDeafened(false);
    expect(mics[0].isMuted).toBe(true);
    expect(client.state.value.muted).toBe(true);
  });

  it("doesn't restore a microphone the person chose to mute while deafened", async () => {
    const { client } = setup(player());
    await client.join();
    await client.setDeafened(true);
    await client.setMuted(false);
    await client.setMuted(true);
    await client.setDeafened(false);
    expect(mics[0].isMuted).toBe(true);
  });

  it("stays deafened and muted across a reconnect and a rejoin", async () => {
    vi.useFakeTimers();
    const { client } = setup(player());
    await client.join();
    await client.setDeafened(true);
    room().emit(EVENTS.Reconnecting);
    room().emit(EVENTS.Reconnected);
    await Promise.resolve();
    expect(mics[0].isMuted).toBe(true);
    room().emit(EVENTS.Disconnected, 0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(rooms).toHaveLength(2);
    expect(client.state.value.deafened).toBe(true);
    expect(mics[1].isMuted).toBe(true);
    const track = hear();
    expect(track.volume).toBe(0);
    expect(track.audible).toBe(false);
  });

  it("is remembered when leaving and joining again", async () => {
    const { client } = setup(player());
    await client.join();
    await client.setDeafened(true);
    client.leave();
    expect(client.state.value.deafened).toBe(true);
    await client.join();
    expect(client.state.value.deafened).toBe(true);
    expect(client.state.value.muted).toBe(true);
    expect(hear().audible).toBe(false);
  });

  it("works for spectators, who have no microphone", async () => {
    const { client } = setup(spectator());
    await client.join();
    await client.setDeafened(true);
    expect(client.state.value.deafened).toBe(true);
    expect(log).not.toContain("mic");
    expect(hear("p2").audible).toBe(false);
  });
});

describe("per-person volume (#306)", () => {
  const hear = (name = "p2") => {
    const friend = room().remoteParticipants.get(name)!;
    const track = new FakeTrack();
    room().emit(EVENTS.TrackSubscribed, track, friend.audio, friend);
    return track;
  };
  const stopHearing = (track: FakeTrack, name = "p2") => {
    const friend = room().remoteParticipants.get(name)!;
    room().emit(EVENTS.TrackUnsubscribed, track, friend.audio, friend);
  };
  const web = { webAudio: () => true };

  it("applies a volume set before we receive them", async () => {
    const { client } = setup(player(), web);
    client.setVolumes({ p2: 150, st: 40 });
    await client.join();
    const p2 = hear();
    const st = hear("st");
    expect(p2.volume).toBe(1.5);
    expect(st.volume).toBe(0.4);
    expect(p2.audible).toBe(true);
  });

  it("applies a change at once to whom we receive, and only to them", async () => {
    const { client } = setup(player(), web);
    await client.join();
    const p2 = hear();
    const st = hear("st");
    client.setVolumes({ p2: 25 });
    expect(p2.volume).toBe(0.25);
    expect(st.volume).toBe(1);
    // removed: back to 100%
    client.setVolumes({});
    expect(p2.volume).toBe(1);
  });

  it("applies it again after a place change (unsubscribed, then subscribed again)", async () => {
    const { client, view } = setup(player(), web);
    client.setVolumes({ p2: 60 });
    await client.join();
    const first = hear();
    expect(first.volume).toBe(0.6);
    // p2 goes to a private chat without us, then comes back
    view(player({ hearing: ["st"] }));
    stopHearing(first);
    expect(container.querySelectorAll("audio")).toHaveLength(0);
    view(player());
    const again = hear();
    expect(again.volume).toBe(0.6);
    expect(again.audible).toBe(true);
  });

  it("applies it again after a full rejoin", async () => {
    vi.useFakeTimers();
    const { client } = setup(player(), web);
    client.setVolumes({ p2: 180 });
    await client.join();
    room().emit(EVENTS.Disconnected, 0);
    await vi.advanceTimersByTimeAsync(1000);
    expect(rooms).toHaveLength(2);
    expect(hear().volume).toBe(1.8);
    client.leave();
    await client.join();
    expect(hear().volume).toBe(1.8);
  });

  it("keeps someone muted for us unattached, and plays them once turned up", async () => {
    const { client } = setup(player(), web);
    client.setVolumes({ p2: 0 });
    await client.join();
    const p2 = hear();
    expect(p2.volume).toBe(0);
    expect(p2.elements).toEqual([]);
    client.setVolumes({ p2: 50 });
    expect(p2.volume).toBe(0.5);
    expect(p2.audible).toBe(true);
    expect(container.querySelectorAll("audio")).toHaveLength(1);
    // muted again: silent, still attached (no second element later)
    client.setVolumes({ p2: 0 });
    expect(p2.volume).toBe(0);
    client.setVolumes({ p2: 100 });
    expect(p2.elements).toHaveLength(1);
    expect(container.querySelectorAll("audio")).toHaveLength(1);
  });

  it("is overridden by deafen, and each volume comes back on undeafen", async () => {
    const { client } = setup(player(), web);
    client.setVolumes({ p2: 150, st: 30 });
    await client.join();
    const p2 = hear();
    const st = hear("st");
    await client.setDeafened(true);
    expect([p2.volume, st.volume]).toEqual([0, 0]);
    // a change while deafened is kept, not played
    client.setVolumes({ p2: 200, st: 30 });
    expect(p2.volume).toBe(0);
    await client.setDeafened(false);
    expect([p2.volume, st.volume]).toEqual([2, 0.3]);
  });

  it("clamps to 0..200%, and to 100% without web audio", async () => {
    const { client } = setup(player(), web);
    client.setVolumes({ p2: 500, st: -20, p3: Number.NaN });
    await client.join();
    expect(hear().volume).toBe(2);
    expect(hear("st").volume).toBe(0);
    expect(hear("p3").volume).toBe(1);
    client.leave();

    const second = setup(player(), { webAudio: () => false });
    second.client.setVolumes({ p2: 150 });
    await second.client.join();
    // an element's volume can't go above 1 (it throws)
    expect(hear().volume).toBe(1);
  });

  it("changes nothing anyone else sees: no signalling, no subscription change", async () => {
    const { client } = setup(player(), web);
    await client.join();
    const p2 = hear();
    const before = [...log];
    const allowed = room().permissions.length;
    client.setVolumes({ p2: 0, st: 200 });
    client.setVolumes({ p2: 120 });
    expect(log).toEqual(before);
    expect(room().permissions).toHaveLength(allowed);
    expect(room().remoteParticipants.get("p2")!.audio.subscribed).toBe(true);
    expect(p2.volume).toBe(1.2);
  });

  it("never plays anyone outside hearing, whatever their volume", async () => {
    const { client } = setup(player({ hearing: ["st"] }), web);
    client.setVolumes({ p2: 200 });
    await client.join();
    const p2 = hear();
    expect(p2.elements).toEqual([]);
    expect(room().remoteParticipants.get("p2")!.audio.subscribed).toBe(false);
    expect(container.querySelectorAll("audio")).toHaveLength(0);
  });

  it("removes the audio of everyone on leave", async () => {
    const { client } = setup(player(), web);
    await client.join();
    hear();
    hear("st");
    expect(container.querySelectorAll("audio")).toHaveLength(2);
    client.leave();
    expect(container.querySelectorAll("audio")).toHaveLength(0);
  });
});

describe("reconnects and leaving", () => {
  it("goes quiet while LiveKit reconnects, and resends the allow list before speaking again", async () => {
    const { client } = setup(player());
    await client.join();
    const r = room();
    r.emit(EVENTS.Reconnecting);
    expect(client.state.value.status).toBe("reconnecting");
    expect(mics[0].isMuted).toBe(true);
    const allowed = r.permissions.length;
    r.emit(EVENTS.Reconnected);
    expect(r.permissions.length).toBe(allowed + 1);
    await vi.waitFor(() => expect(mics[0].isMuted).toBe(false));
    expect(client.state.value.status).toBe("on");
  });

  it("stays muted after a reconnect if it was muted", async () => {
    const { client } = setup(player());
    await client.join();
    await client.setMuted(true);
    room().emit(EVENTS.Reconnecting);
    room().emit(EVENTS.Reconnected);
    await Promise.resolve();
    expect(mics[0].isMuted).toBe(true);
  });

  it("rejoins with a fresh token after being disconnected, keeping its mute choice", async () => {
    vi.useFakeTimers();
    const { client } = setup(player());
    await client.join();
    await client.setMuted(true);
    room().emit(EVENTS.Disconnected, 0); // LiveKit gave up
    expect(client.state.value.status).toBe("reconnecting");
    await vi.advanceTimersByTimeAsync(1000);
    expect(rooms).toHaveLength(2);
    expect(client.state.value.status).toBe("on");
    expect(room().published).toHaveLength(1);
    expect(mics[1].isMuted).toBe(true);
    expect(client.state.value.muted).toBe(true);
  });

  it("gives up after repeated failures", async () => {
    vi.useFakeTimers();
    const { client } = setup(player());
    await client.join();
    for (let i = 0; i <= MAX_REJOINS; i++) {
      tokens.push({ ok: false, error: "unavailable" });
    }
    room().emit(EVENTS.Disconnected, 0);
    await vi.advanceTimersByTimeAsync(1000 * (MAX_REJOINS + 2));
    expect(client.state.value).toMatchObject({
      status: "off",
      error: "unavailable",
    });
  });

  it("stops when the same account joins voice elsewhere", async () => {
    const { client } = setup(player());
    await client.join();
    room().emit(EVENTS.Disconnected, DISCONNECT.DUPLICATE_IDENTITY);
    expect(client.state.value).toMatchObject({
      status: "off",
      error: "joined_elsewhere",
    });
  });

  it("retries when connecting fails", async () => {
    vi.useFakeTimers();
    const { client } = setup(player(), {
      createRoom: () => {
        const r = new FakeRoom(log);
        r.failConnect = rooms.length === 0;
        rooms.push(r);
        return r;
      },
    });
    await client.join();
    expect(client.state.value.status).toBe("reconnecting");
    await vi.advanceTimersByTimeAsync(1000);
    expect(client.state.value.status).toBe("on");
  });

  // Power switching (infra/README.md): the game server can be up while
  // LiveKit is still starting, or down. Tokens are minted, connecting fails.
  it("shows 'unavailable' when LiveKit is down, without throwing", async () => {
    vi.useFakeTimers();
    const { client } = setup(player(), {
      createRoom: () => {
        const r = new FakeRoom(log);
        r.failConnect = true;
        rooms.push(r);
        return r;
      },
    });
    await client.join();
    await vi.advanceTimersByTimeAsync(1000 * (MAX_REJOINS + 2));
    expect(client.state.value).toMatchObject({
      status: "off",
      error: "unavailable",
    });
    expect(rooms).toHaveLength(MAX_REJOINS + 1);
    expect(mics.every((m) => m.stopped)).toBe(true);
  });

  it("leaves: disconnects, releases the microphone and removes audio", async () => {
    const { client } = setup(player());
    await client.join();
    const friend = room().remoteParticipants.get("p2")!;
    room().emit(EVENTS.TrackSubscribed, new FakeTrack(), friend.audio, friend);
    client.leave();
    expect(room().disconnected).toBe(true);
    expect(mics[0].stopped).toBe(true);
    expect(container.children).toHaveLength(0);
    expect(client.state.value.status).toBe("off");
    // a late event from the old room changes nothing
    room().emit(EVENTS.Disconnected, 0);
    expect(client.state.value.status).toBe("off");
  });

  it("never connects if it left while joining", async () => {
    let release!: () => void;
    const { client } = setup(player(), {
      createMicrophone: () =>
        new Promise<MicrophoneLike>((resolve) => {
          release = () => resolve(new FakeMic());
        }),
    });
    const joining = client.join();
    client.leave();
    release();
    await joining;
    expect(rooms).toEqual([]);
    expect(client.state.value.status).toBe("off");
  });
});

describe("track permissions (#129)", () => {
  it("gives hearers the microphone, viewers the camera, and a track without a sid to nobody", () => {
    const voice = { hearers: ["a", "b"], viewers: ["b", "c"] };
    expect(
      trackPermissions(voice, { microphone: "TR_m", camera: "TR_c" }),
    ).toEqual([
      { participantIdentity: "a", allowAll: false, allowedTrackSids: ["TR_m"] },
      {
        participantIdentity: "b",
        allowAll: false,
        allowedTrackSids: ["TR_m", "TR_c"],
      },
      { participantIdentity: "c", allowAll: false, allowedTrackSids: ["TR_c"] },
    ]);
    expect(trackPermissions(voice, { microphone: null, camera: null })).toEqual(
      ["a", "b", "c"].map((id) => ({
        participantIdentity: id,
        allowAll: false,
        allowedTrackSids: [],
      })),
    );
  });

  it("publishes the microphone allowed to nobody, then names it for the hearers", async () => {
    const { client } = setup(player());
    await client.join();
    const r = room();
    const publishAt = log.indexOf("publish");
    // the list in force when it went out named no track
    expect(r.trackPermissions[0].every((p) => !p.allowedTrackSids.length)).toBe(
      true,
    );
    expect(log.slice(publishAt + 1)).toContain("allow [listener:1,p2,st]");
    expect(r.allowed()).toEqual({
      "listener:1": ["TR_own_microphone"],
      p2: ["TR_own_microphone"],
      st: ["TR_own_microphone"],
    });
  });
});

describe("the camera (#129)", () => {
  /** By day: p1 may publish a camera, seen by everyone, and sees p2 and st. */
  const day = (over: Partial<VoiceView> = {}) =>
    player({
      canPublishVideo: true,
      viewers: ["listener:1", "p2", "p3", "st"],
      seeing: ["p2", "p3", "st"],
      ...over,
    });
  /** Night outside a storyteller conversation: no camera at all. */
  const night = () =>
    player({ canPublishVideo: false, viewers: [], seeing: [] });

  it("is off until asked; turning it on publishes it, hidden until its sid goes to the viewers", async () => {
    const { client } = setup(day());
    await client.join();
    expect(log).not.toContain("camera");
    await client.setCamera(true);
    const r = room();
    const at = log.indexOf("publish camera");
    expect(at).toBeGreaterThan(-1);
    // just before it went out, no camera sid was allowed to anyone
    const before = r.trackPermissions[r.trackPermissions.length - 2];
    expect(before.flatMap((p) => p.allowedTrackSids)).not.toContain(
      "TR_own_camera",
    );
    expect(r.allowed()).toEqual({
      "listener:1": ["TR_own_microphone", "TR_own_camera"],
      p2: ["TR_own_microphone", "TR_own_camera"],
      p3: ["TR_own_camera"], // sees us, can't hear us
      st: ["TR_own_microphone", "TR_own_camera"],
    });
    expect(client.state.value).toMatchObject({
      cameraWanted: true,
      cameraOn: true,
      canPublishVideo: true,
    });
    // we see ourselves
    expect(client.state.value.videos.p1).toBe(cameras[0]);
  });

  it("turned on before joining, it starts with voice", async () => {
    const { client } = setup(day());
    await client.setCamera(true);
    expect(log).toEqual([]);
    await client.join();
    expect(log).toContain("publish camera");
  });

  it("stops at night and comes back by day, still wanted", async () => {
    const { client, view } = setup(day());
    await client.join();
    await client.setCamera(true);
    view(night());
    await vi.waitFor(() => expect(log).toContain("unpublish"));
    expect(cameras[0].stopped).toBe(true);
    expect(client.state.value).toMatchObject({
      cameraWanted: true,
      cameraOn: false,
      canPublishVideo: false,
    });
    expect(client.state.value.videos).toEqual({});
    expect(room().allowed()).toEqual({
      "listener:1": ["TR_own_microphone"],
      p2: ["TR_own_microphone"],
      st: ["TR_own_microphone"],
    });
    view(day());
    await vi.waitFor(() => expect(cameras).toHaveLength(2));
    await vi.waitFor(() => expect(client.state.value.cameraOn).toBe(true));
  });

  it("subscribes only to the cameras we may see, and lets the UI show them", async () => {
    const { client, view } = setup(day({ seeing: ["p2"] }));
    await client.join();
    const r = room();
    const p2 = r.remoteParticipants.get("p2")!;
    const p3 = r.remoteParticipants.get("p3")!;
    const cam2 = new FakePublication("video", log, "p2", "camera");
    const cam3 = new FakePublication("video", log, "p3", "camera");
    r.emit(EVENTS.TrackPublished, cam2, p2);
    r.emit(EVENTS.TrackPublished, cam3, p3);
    expect(cam2.subscribed).toBe(true);
    expect(cam3.subscribed).toBe(false);
    // a screen share or anything else isn't taken
    const other = new FakePublication("video", log, "p2", "screen_share");
    r.emit(EVENTS.TrackPublished, other, p2);
    expect(other.subscribed).toBeNull();
    const track = new FakeTrack();
    r.emit(EVENTS.TrackSubscribed, track, cam2, p2);
    expect(client.state.value.videos.p2).toBe(track);
    // a forced subscription to someone we may not see is dropped
    r.emit(EVENTS.TrackSubscribed, new FakeTrack(), cam3, p3);
    expect(cam3.subscribed).toBe(false);
    expect(client.state.value.videos.p3).toBeUndefined();
    // night: p2's camera goes at once, before LiveKit says so
    p2.trackPublications.set("TR_cam", cam2);
    view(night());
    expect(cam2.subscribed).toBe(false);
    expect(client.state.value.videos).toEqual({});
    r.emit(EVENTS.TrackUnsubscribed, track, cam2, p2);
    expect(client.state.value.videos).toEqual({});
  });

  it("a refused camera is no longer wanted; a refused publish says so", async () => {
    cameraError = new Error("NotAllowedError");
    const { client } = setup(day());
    await client.join();
    await client.setCamera(true);
    expect(client.state.value).toMatchObject({
      cameraWanted: false,
      cameraOn: false,
      cameraError: "camera_denied",
    });
    cameraError = null;
    room().failPublish.add("camera");
    await client.setCamera(true);
    expect(cameras[0].stopped).toBe(true);
    expect(client.state.value).toMatchObject({
      cameraOn: false,
      cameraError: "camera_unavailable",
    });
  });

  it("a camera refused while the grant is on its way is tried again", async () => {
    vi.useFakeTimers();
    const { client } = setup(day());
    await client.join();
    room().failPublish.add("camera");
    await client.setCamera(true);
    expect(client.state.value.cameraOn).toBe(false);
    room().failPublish.clear();
    await vi.advanceTimersByTimeAsync(CAMERA_RETRY_MS);
    expect(client.state.value).toMatchObject({
      cameraOn: true,
      cameraError: null,
    });
  });

  it("a camera the server unpublished is let go, and published again once allowed", async () => {
    const { client, view } = setup(day());
    await client.join();
    await client.setCamera(true);
    const first = cameras[0];
    // LiveKit took it away (the grant) before the view said so
    room().failPublish.add("camera");
    room().emit(EVENTS.LocalTrackUnpublished, { track: first });
    expect(first.stopped).toBe(true);
    view(night());
    await vi.waitFor(() =>
      expect(client.state.value).toMatchObject({ cameraOn: false }),
    );
    room().failPublish.clear();
    view(day());
    await vi.waitFor(() => expect(client.state.value.cameraOn).toBe(true));
    expect(client.state.value.videos.p1).not.toBe(first);
  });

  it("takes cameras at the low layer, and the focus view's people at the high one", async () => {
    const { client } = setup(day({ seeing: ["p2", "p3"] }));
    await client.join();
    const r = room();
    const quality: Record<string, number> = {};
    const camera = (id: string) => {
      const p = r.remoteParticipants.get(id)!;
      const cam = Object.assign(
        new FakePublication("video", log, id, "camera"),
        {
          setVideoQuality: (q: number) => (quality[id] = q),
        },
      );
      p.trackPublications.set(`TR_cam_${id}`, cam);
      r.emit(EVENTS.TrackPublished, cam, p);
    };
    camera("p2");
    camera("p3");
    expect(quality).toEqual({ p2: VIDEO_QUALITY.LOW, p3: VIDEO_QUALITY.LOW });
    client.setFocused(["p1", "p2"]);
    expect(quality).toEqual({ p2: VIDEO_QUALITY.HIGH, p3: VIDEO_QUALITY.LOW });
    client.setFocused([]);
    expect(quality).toEqual({ p2: VIDEO_QUALITY.LOW, p3: VIDEO_QUALITY.LOW });
  });

  it("a spectator never publishes one", async () => {
    const { client } = setup(spectator({ seeing: ["p1", "p2", "st"] }));
    await client.join();
    await client.setCamera(true);
    expect(log).not.toContain("camera");
    expect(room().published).toEqual([]);
  });

  it("is hidden while reconnecting and back after, and stopped on leaving", async () => {
    const { client } = setup(day());
    await client.join();
    await client.setCamera(true);
    room().emit(EVENTS.Reconnecting);
    expect(cameras[0].isMuted).toBe(true);
    room().emit(EVENTS.Reconnected);
    expect(cameras[0].isMuted).toBe(false);
    client.leave();
    expect(cameras[0].stopped).toBe(true);
    expect(client.state.value).toMatchObject({
      cameraOn: false,
      cameraWanted: true,
      videos: {},
    });
  });
});

describe("views that change nothing for voice (#168)", () => {
  /** Real engine views: p1's voice lists before and after chat messages. */
  const chatViews = (messages: number) => {
    let state = seatedGame();
    const views = [viewOf(state, "p1").voice!];
    for (let i = 0; i < messages; i++) {
      state = must(state, as("p2"), {
        type: "sendMessage",
        channel: "public",
        text: `hello ${i}`,
      });
      views.push(viewOf(state, "p1").voice!);
    }
    return views;
  };

  it("sends no subscription permissions for a chat message", async () => {
    const [first, ...later] = chatViews(5);
    // every view brings a new voice object, with the same lists
    expect(later[0]).not.toBe(first);
    expect(later[0]).toEqual(first);
    const { client, view } = setup(first);
    await client.join();
    const r = room();
    const sent = r.permissions.length;
    const subscribes = log.filter((l) => l.startsWith("subscribe")).length;
    const state = client.state.value;
    for (const voice of later) view(voice);
    // setTrackSubscriptionPermissions calls for 5 chat messages: 0 (was 5)
    expect(r.permissions.length - sent).toBe(0);
    expect(log.filter((l) => l.startsWith("subscribe")).length).toBe(
      subscribes,
    );
    // and the state (with its speaking list) is the same object
    expect(client.state.value).toBe(state);
  });

  it("still sends them when a list changes", async () => {
    const { client, view } = setup(player());
    await client.join();
    const sent = room().permissions.length;
    view(player());
    view(player({ hearers: ["p2", "st"] }));
    expect(room().permissions.length - sent).toBe(1);
    expect(room().permissions.at(-1)).toEqual(["p2", "st"]);
  });

  it("keeps the state when LiveKit reports the same speakers again", async () => {
    const { client } = setup(player());
    await client.join();
    room().emit(EVENTS.ActiveSpeakersChanged, [{ identity: "p2" }]);
    const state = client.state.value;
    room().emit(EVENTS.ActiveSpeakersChanged, [{ identity: "p2" }]);
    // p3 is not someone we hear: the shown list is unchanged
    room().emit(EVENTS.ActiveSpeakersChanged, [
      { identity: "p2" },
      { identity: "p3" },
    ]);
    expect(client.state.value).toBe(state);
  });
});

describe("lifecycle gaps (#168)", () => {
  it("leaving cancels a pending camera retry", async () => {
    vi.useFakeTimers();
    const { client } = setup(
      player({ canPublishVideo: true, viewers: ["p2"], seeing: ["p2"] }),
    );
    await client.join();
    room().failPublish.add("camera");
    await client.setCamera(true);
    expect(vi.getTimerCount()).toBe(1);
    client.leave();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("doesn't unmute the microphone while reconnecting, when undeafened then", async () => {
    const { client } = setup(player());
    await client.join();
    await client.setDeafened(true);
    room().emit(EVENTS.Reconnecting);
    await client.setDeafened(false);
    // the allow list hasn't been sent again yet: stay silent
    expect(mics[0].isMuted).toBe(true);
    room().emit(EVENTS.Reconnected);
    await vi.waitFor(() => expect(mics[0].isMuted).toBe(false));
    expect(client.state.value.muted).toBe(false);
  });

  it("shows the microphone muted after a reconnect if deafened meanwhile", async () => {
    const { client } = setup(player());
    await client.join();
    room().emit(EVENTS.Reconnecting);
    await client.setDeafened(true);
    room().emit(EVENTS.Reconnected);
    await Promise.resolve();
    expect(mics[0].isMuted).toBe(true);
    expect(client.state.value).toMatchObject({ status: "on", muted: true });
  });
});
