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
  type MicrophoneLike,
  type RoomLike,
  type VoiceDeps,
} from "@/game/voice/voiceClient";
import type { VoiceTokenResult } from "@/game/remoteClient";

type Log = string[];

class FakePublication {
  subscribed: boolean | null = null;
  readonly kind: string;
  readonly log: Log;
  readonly owner: string;
  constructor(kind: string, log: Log, owner: string) {
    this.kind = kind;
    this.log = log;
    this.owner = owner;
  }
  setSubscribed(value: boolean) {
    this.subscribed = value;
    this.log.push(`${value ? "subscribe" : "unsubscribe"} ${this.owner}`);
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
  published: MicrophoneLike[] = [];
  failConnect = false;
  readonly localParticipant;
  readonly log: Log;

  constructor(log: Log) {
    this.log = log;
    this.localParticipant = {
      setTrackSubscriptionPermissions: (
        all: boolean,
        list: { participantIdentity: string; allowAll: boolean }[],
      ) => {
        expect(all).toBe(false);
        for (const p of list) expect(p.allowAll).toBe(true);
        const ids = list.map((p) => p.participantIdentity);
        this.permissions.push(ids);
        log.push(`allow [${ids.join(",")}]`);
      },
      publishTrack: async (track: MicrophoneLike) => {
        this.published.push(track);
        log.push("publish");
      },
    };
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

const player = (over: Partial<VoiceView> = {}): VoiceView => ({
  identity: "p1",
  canPublish: true,
  hearers: ["listener:1", "p2", "st"],
  hearing: ["p2", "st"],
  ...over,
});

const spectator = (over: Partial<VoiceView> = {}): VoiceView => ({
  identity: "listener:1",
  canPublish: false,
  hearers: [],
  hearing: ["p1", "p2", "st"],
  ...over,
});

let log: Log;
let rooms: FakeRoom[];
let mics: FakeMic[];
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
  const hear = (name = "p2") => {
    const friend = room().remoteParticipants.get(name)!;
    room().emit(EVENTS.TrackSubscribed, new FakeTrack(), friend.audio, friend);
    return Array.from(container.querySelectorAll("audio"));
  };

  it("mutes the microphone and silences what we hear, changing nothing for others", async () => {
    const { client } = setup(player());
    await client.join();
    const [before] = hear();
    expect(before.muted).toBe(false);
    const allowed = room().permissions.length;
    await client.setDeafened(true);
    expect(client.state.value.deafened).toBe(true);
    expect(client.state.value.muted).toBe(true);
    expect(mics[0].isMuted).toBe(true);
    expect(before.muted).toBe(true);
    // what others hear of us is the mic's mute only: no new allow lists
    expect(room().permissions).toHaveLength(allowed);
    // and new speakers are silent too
    expect(hear("st")[1].muted).toBe(true);
  });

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

  it("restores hearing and the earlier microphone state when undeafened", async () => {
    const { client } = setup(player());
    await client.join();
    const [audio] = hear();
    await client.setDeafened(true);
    await client.setDeafened(false);
    expect(audio.muted).toBe(false);
    expect(mics[0].isMuted).toBe(false);
    expect(client.state.value.muted).toBe(false);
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
    const [audio] = hear();
    expect(audio.muted).toBe(true);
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
    expect(hear()[0].muted).toBe(true);
  });

  it("works for spectators, who have no microphone", async () => {
    const { client } = setup(spectator());
    await client.join();
    await client.setDeafened(true);
    expect(client.state.value.deafened).toBe(true);
    expect(log).not.toContain("mic");
    expect(hear("p2")[0].muted).toBe(true);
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
