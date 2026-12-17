import { afterEach, describe, expect, it, vi } from "vitest";
import { watch } from "vue";
import {
  LOCAL_STORYTELLER,
  LocalGameClient,
  STORAGE_KEY,
  freshLocalGame,
  isGameState,
} from "../../helpers/localClient.ts";
import { COUNTDOWN_MS } from "../../../engine/slices/voting.ts";
import {
  as,
  memoryStorage,
  must,
  seatedGame,
  testClient,
} from "../../helpers/game.ts";

afterEach(() => {
  vi.useRealTimers();
});

const saved = (storage: ReturnType<typeof memoryStorage>) =>
  JSON.parse(storage.data.get(STORAGE_KEY)!);

describe("LocalGameClient: first run", () => {
  it("creates a game with the local storyteller and saves it", () => {
    const storage = memoryStorage();
    const client = new LocalGameClient({ storage });
    expect(client.mode).toBe("local");
    expect(client.me.value).toBe(LOCAL_STORYTELLER);
    expect(client.view.value.me?.kind).toBe("storyteller");
    expect(client.view.value.grimoire).not.toBeNull();
    expect(saved(storage)).toEqual({ version: 1, state: client.state });
  });

  it("works without storage", () => {
    const client = new LocalGameClient({ storage: null });
    expect(client.view.value.me?.id).toBe(LOCAL_STORYTELLER);
  });
});

describe("LocalGameClient: send", () => {
  it("applies a command as the storyteller and updates the view", async () => {
    const { client } = testClient();
    const before = client.view.value;
    expect(await client.send({ type: "addSeats", count: 3 })).toEqual({
      ok: true,
    });
    expect(client.view.value).not.toBe(before);
    expect(client.view.value.public.seats).toHaveLength(3);
    expect(before.public.seats).toHaveLength(0);
  });

  it("returns the engine's error and changes nothing on a rejection", async () => {
    const { client } = testClient();
    const before = client.view.value;
    const result = await client.send({ type: "removeSeat", seat: "nope" });
    expect(result).toEqual({ ok: false, error: "unknown seat nope" });
    expect(client.view.value).toBe(before);
  });

  it("rejects commands the member isn't allowed", async () => {
    const { client } = testClient({ state: seatedGame(), me: "p1" });
    const result = await client.send({ type: "setPhase", time: "night" });
    expect(result).toEqual({ ok: false, error: "not allowed: setPhase" });
  });

  it("is reactive: watchers see each new view", async () => {
    const { client } = testClient();
    const seen: number[] = [];
    watch(client.view, (v) => seen.push(v.public.seats.length), {
      flush: "sync",
    });
    await client.send({ type: "addSeat" });
    await client.send({ type: "addSeat" });
    expect(seen).toEqual([1, 2]);
  });

  it("hands out frozen views, so components can't edit them by mistake", () => {
    const { client } = testClient({ state: seatedGame() });
    const view = client.view.value;
    expect(Object.isFrozen(view)).toBe(true);
    expect(Object.isFrozen(view.public.seatsById[view.public.seats[0]])).toBe(
      true,
    );
  });

  it("turns an engine crash into an error result", async () => {
    // the state is corrupted behind the engine's back (a stray null seat
    // record), so a valid command makes its handler throw
    const state = structuredClone(seatedGame());
    (state.public.seatsById as Record<string, unknown>)["stray"] = null;
    const { client } = testClient({ state });
    vi.spyOn(console, "error").mockImplementation(() => {});
    const before = client.view.value;
    const result = await client.send({ type: "lowerHands" });
    expect(result).toEqual({ ok: false, error: "couldn't lowerHands" });
    expect(console.error).toHaveBeenCalled();
    expect(client.view.value).toBe(before);
  });

  it("refuses commands after dispose", async () => {
    const { client } = testClient();
    client.dispose();
    expect(await client.send({ type: "addSeat" })).toEqual({
      ok: false,
      error: "the game is closed",
    });
  });
});

describe("LocalGameClient: persistence", () => {
  it("saves the whole state under one versioned key after each command", async () => {
    const storage = memoryStorage();
    const client = new LocalGameClient({ storage });
    await client.send({ type: "addSeats", count: 2 });
    await client.send({ type: "setPhase", time: "night" });
    expect(saved(storage)).toEqual({ version: 1, state: client.state });
    expect([...storage.data.keys()]).toEqual([STORAGE_KEY]);
  });

  it("reloads the saved game", async () => {
    const storage = memoryStorage();
    const first = new LocalGameClient({ storage });
    await first.send({ type: "addSeats", count: 2 });
    await first.send({ type: "setEdition", editionId: "bmr" });
    first.dispose();

    const second = new LocalGameClient({ storage });
    expect(second.state).toEqual(first.state);
    expect(second.view.value.public.script.edition.id).toBe("bmr");
  });

  it("loads a game saved before conversations existed", async () => {
    const storage = memoryStorage();
    const first = new LocalGameClient({ storage });
    await first.send({ type: "addSeats", count: 2 });
    first.dispose();
    const old = saved(storage);
    delete old.state.conversations;
    delete old.state.spectatorLocations;
    storage.setItem(STORAGE_KEY, JSON.stringify(old));

    const second = new LocalGameClient({ storage });
    expect(second.state).toEqual(first.state);
    expect(second.view.value.conversations.byId).toEqual({});
  });

  it.each([
    ["unparseable JSON", "{not json"],
    ["another storage version", JSON.stringify({ version: 2, state: {} })],
    ["the old format", JSON.stringify([{ name: "Alice" }])],
    ["a state of the wrong shape", JSON.stringify({ version: 1, state: {} })],
    [
      "a state with a broken seat list",
      JSON.stringify({
        version: 1,
        state: {
          ...freshLocalGame(),
          public: { ...freshLocalGame().public, seats: ["s1"] },
        },
      }),
    ],
    [
      "a game this browser isn't the storyteller of",
      JSON.stringify({ version: 1, state: seatedGame() }),
    ],
  ])("starts a fresh game from %s", (_, raw) => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const storage = memoryStorage({ [STORAGE_KEY]: raw });
    const client = new LocalGameClient({ storage });
    expect(client.state).toEqual(freshLocalGame());
    expect(saved(storage)).toEqual({ version: 1, state: freshLocalGame() });
    expect(console.warn).toHaveBeenCalled();
  });

  it("keeps working when saving fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const storage = memoryStorage();
    storage.setItem = () => {
      throw new Error("QuotaExceededError");
    };
    const client = new LocalGameClient({ storage });
    expect(await client.send({ type: "addSeat" })).toEqual({ ok: true });
    expect(client.view.value.public.seats).toHaveLength(1);
  });

  it("doesn't save a seeded state until it changes", async () => {
    const storage = memoryStorage();
    const client = new LocalGameClient({
      storage,
      state: seatedGame(),
      me: "st",
    });
    expect(storage.data.size).toBe(0);
    await client.send({ type: "addSeat" });
    expect(saved(storage).state).toEqual(client.state);
  });

  it("isGameState accepts a real state", () => {
    expect(isGameState(seatedGame())).toBe(true);
    expect(isGameState(null)).toBe(false);
  });
});

describe("LocalGameClient: the vote clock", () => {
  const nominated = async () => {
    const { client } = testClient({ state: seatedGame() });
    const [a, b] = client.view.value.public.seats;
    await client.send({ type: "nominate", nominator: a, nominee: b });
    return client;
  };

  it("ticks the vote forward with a single-shot timer", async () => {
    vi.useFakeTimers();
    const client = await nominated();
    await client.send({ type: "startVote", countdown: false });
    expect(client.view.value.public.nomination?.lockedUpTo).toBe(1);
    expect(vi.getTimerCount()).toBe(1);

    vi.advanceTimersByTime(999);
    expect(client.view.value.public.nomination?.lockedUpTo).toBe(1);
    vi.advanceTimersByTime(1);
    expect(client.view.value.public.nomination?.lockedUpTo).toBe(2);
    expect(vi.getTimerCount()).toBe(1); // the tick scheduled the next one

    // 4 seats: locks 3, 4, 5 (= every seat), then stops
    vi.advanceTimersByTime(3000);
    expect(client.view.value.public.nomination?.lockedUpTo).toBe(5);
    expect(client.view.value.public.nomination?.inProgress).toBe(false);
    expect(vi.getTimerCount()).toBe(0);
  });

  it("waits for the countdown first", async () => {
    vi.useFakeTimers();
    const client = await nominated();
    await client.send({ type: "startVote", countdown: true });
    vi.advanceTimersByTime(COUNTDOWN_MS - 1);
    expect(client.view.value.public.nomination?.countingDown).toBe(true);
    vi.advanceTimersByTime(1);
    expect(client.view.value.public.nomination?.lockedUpTo).toBe(1);
  });

  it("cancels the timer on pause and schedules it again on resume", async () => {
    vi.useFakeTimers();
    const client = await nominated();
    await client.send({ type: "startVote", countdown: false });
    await client.send({ type: "pauseVote" });
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(5000);
    expect(client.view.value.public.nomination?.lockedUpTo).toBe(1);
    await client.send({ type: "resumeVote" });
    vi.advanceTimersByTime(1000);
    expect(client.view.value.public.nomination?.lockedUpTo).toBe(2);
  });

  it("stops ticking when the nomination ends, or the client is disposed", async () => {
    vi.useFakeTimers();
    const client = await nominated();
    await client.send({ type: "startVote", countdown: false });
    await client.send({ type: "endNomination" });
    expect(vi.getTimerCount()).toBe(0);

    const other = await nominated();
    await other.send({ type: "startVote", countdown: false });
    other.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });

  it("restarts the clock after a reload mid-vote", async () => {
    vi.useFakeTimers();
    const storage = memoryStorage();
    let state = must(seatedGame(), as("st"), {
      type: "nominate",
      nominator: "s1",
      nominee: "s2",
    });
    state = must(state, as("st"), { type: "startVote", countdown: false });
    storage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, state }));
    const client = new LocalGameClient({ storage, me: "st" });
    vi.advanceTimersByTime(1000);
    expect(client.view.value.public.nomination?.lockedUpTo).toBe(2);
  });
});

describe("LocalGameClient: effects", () => {
  const toldGame = () => {
    // p1 is seated in s1 with a role; sending characters notifies p1
    return must(seatedGame(), as("st"), {
      type: "assignRole",
      seat: "s1",
      roleId: "imp",
    });
  };

  it("plays the role sound when this member is notified", () => {
    const { client, playSound } = testClient({ state: toldGame(), me: "p1" });
    client.act(as("st"), { type: "sendCharacters" });
    expect(playSound).toHaveBeenCalledTimes(1);
  });

  it("doesn't play it while muted", () => {
    const { client, playSound } = testClient({
      state: toldGame(),
      me: "p1",
      isMuted: () => true,
    });
    client.act(as("st"), { type: "sendCharacters" });
    expect(playSound).not.toHaveBeenCalled();
  });

  it("doesn't play it for notifications meant for someone else", async () => {
    const { client, playSound } = testClient({ state: toldGame() });
    await client.send({ type: "sendCharacters" });
    expect(playSound).not.toHaveBeenCalled();
  });

  it("reports analytics effects", async () => {
    const { client, track } = testClient({ state: toldGame() });
    await client.send({ type: "sendCharacters" });
    expect(track).toHaveBeenCalledWith("send_roles", {
      edition: "tb",
      player_count: 4,
    });
  });

  // ported from tests/unit/store/edition.test.js (the old analyticsPlugin)
  it("reports day and night lengths from its own clock", async () => {
    let now = 1_000_000;
    const { client, track } = testClient({
      state: toldGame(),
      now: () => now,
    });
    const phase = (time: "day" | "night") =>
      client.send({ type: "setPhase", time });
    // the first nightfall starts the clock: the first day's start is unknown
    await phase("night");
    expect(track).not.toHaveBeenCalled();
    now += 90_500;
    await phase("day");
    expect(track).toHaveBeenLastCalledWith("night_end", {
      duration: 90,
      nightNumber: 1,
      playerCount: 4,
      edition: "tb",
    });
    now += 300_000;
    await phase("night");
    expect(track).toHaveBeenLastCalledWith("day_end", {
      duration: 300,
      nightNumber: 2,
      playerCount: 4,
      edition: "tb",
    });
    expect(track).toHaveBeenCalledTimes(2);
  });
});
