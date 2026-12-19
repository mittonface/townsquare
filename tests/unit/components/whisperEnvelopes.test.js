import { afterEach, describe, expect, it, vi } from "vitest";
import TownSquare from "@/components/TownSquare.vue";
import { BLIP_MS, FLY_MS } from "@/game/whispers.ts";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

// Neighbour envelopes (#333) over the town square. seatedGame(): p1, p2 and
// p3 in s1..s3, s4 empty; p1 and p2 are neighbours, as are p2 and p3.

const dm = (to, text) => ({
  type: "sendMessage",
  channel: "neighbour",
  to,
  text,
});

const envelopes = (wrapper) =>
  wrapper.findAll('[data-test="whisper-envelope"]').map((e) => ({
    from: e.attributes("data-from"),
    to: e.attributes("data-to"),
    size: e.attributes("data-size"),
    mode: e.attributes("data-mode"),
    at: e.attributes("data-at"),
  }));

const flush = async (wrapper) => {
  await wrapper.vm.$nextTick();
  await wrapper.vm.$nextTick();
};

afterEach(() => vi.useRealTimers());

describe("WhisperEnvelopes (#333)", () => {
  it("flies an envelope from the sender's seat to the recipient's, for an onlooker", async () => {
    vi.useFakeTimers();
    const { wrapper, client } = mountWithGame(TownSquare, {
      state: seatedGame(),
      me: "p3",
    });
    expect(envelopes(wrapper)).toEqual([]);
    client.act(as("p1"), dm("p2", "psst"));
    await flush(wrapper);
    expect(envelopes(wrapper)).toEqual([
      { from: "s1", to: "s2", size: "small", mode: "fly", at: "between" },
    ]);
    // gone once it has landed
    vi.advanceTimersByTime(FLY_MS + 10);
    await flush(wrapper);
    expect(envelopes(wrapper)).toEqual([]);
  });

  it("sizes the envelope by the message's bucket", async () => {
    const { wrapper, client } = mountWithGame(TownSquare, {
      state: seatedGame(),
      me: "st",
    });
    client.act(as("p2"), dm("p3", "x".repeat(300)));
    await flush(wrapper);
    expect(envelopes(wrapper)).toMatchObject([
      { from: "s2", to: "s3", size: "large" },
    ]);
  });

  it("never replays whispers already there when the game is first seen", async () => {
    let state = seatedGame();
    state = must(state, as("p1"), dm("p2", "before you came"));
    const { wrapper, client } = mountWithGame(TownSquare, { state, me: "p3" });
    await flush(wrapper);
    expect(envelopes(wrapper)).toEqual([]);
    // later news still shows
    client.act(as("p3"), dm("p2", "now"));
    await flush(wrapper);
    expect(envelopes(wrapper)).toMatchObject([{ from: "s3", to: "s2" }]);
  });

  it("shows nothing for storyteller, public or spectator-room messages", async () => {
    const { wrapper, client } = mountWithGame(TownSquare, {
      state: must(seatedGame(), as("st"), { type: "setPhase", time: "night" }),
      me: "p3",
    });
    client.act(as("p1"), {
      type: "sendMessage",
      channel: "storyteller",
      text: "hi",
    });
    client.act(as("st"), {
      type: "sendMessage",
      channel: "storyteller",
      to: "p1",
      text: "hello",
    });
    client.act(as("p1"), { type: "sendMessage", channel: "public", text: "x" });
    client.act(as("spec"), {
      type: "sendMessage",
      channel: "spectators",
      text: "x",
    });
    await flush(wrapper);
    expect(envelopes(wrapper)).toEqual([]);
  });

  it("with animations off, shows a motionless envelope at both seats instead", async () => {
    vi.useFakeTimers();
    const { wrapper, client } = mountWithGame(TownSquare, {
      state: seatedGame(),
      me: "p3",
      ui: { isStatic: true },
    });
    client.act(as("p2"), dm("p1", "x".repeat(100)));
    await flush(wrapper);
    expect(envelopes(wrapper)).toEqual([
      { from: "s2", to: "s1", size: "medium", mode: "blip", at: "from" },
      { from: "s2", to: "s1", size: "medium", mode: "blip", at: "to" },
    ]);
    vi.advanceTimersByTime(BLIP_MS + 10);
    await flush(wrapper);
    expect(envelopes(wrapper)).toEqual([]);
  });

  it("does the same when the system asks for reduced motion", async () => {
    const matchMedia = vi
      .spyOn(window, "matchMedia")
      .mockImplementation((query) => ({
        matches: query.includes("reduce"),
        media: query,
        addEventListener() {},
        removeEventListener() {},
      }));
    try {
      const { wrapper, client } = mountWithGame(TownSquare, {
        state: seatedGame(),
        me: "p1",
      });
      client.act(as("p1"), dm("p2", "hi"));
      await flush(wrapper);
      expect(envelopes(wrapper).map((e) => e.mode)).toEqual(["blip", "blip"]);
    } finally {
      matchMedia.mockRestore();
    }
  });
});
