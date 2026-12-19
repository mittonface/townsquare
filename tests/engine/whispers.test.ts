import { describe, expect, it } from "vitest";
import {
  MAX_CHAT_TEXT,
  MAX_WHISPERS,
  normalizeState,
  view,
  whisperSize,
} from "../../engine/index.ts";
import type { ChatChannel, Command, GameState } from "../../engine/index.ts";
import { as, must, run, seatedGame } from "./fixtures.ts";

// Neighbour envelopes (#333). seatedGame(): p1, p2 and p3 sit in s1, s2 and
// s3; s4 is empty. p1 and p2 are neighbours, as are p2 and p3.

const send = (channel: ChatChannel, text: string, to?: string): Command => ({
  type: "sendMessage",
  channel,
  ...(to === undefined ? {} : { to }),
  text,
});

const ZWSP = String.fromCharCode(0x200b); // removed by cleaning

const VIEWERS = ["st", "p1", "p2", "p3", "spec", "nobody"];

describe("whispers: the public trace of a neighbour message (#333)", () => {
  it("buckets lengths: small up to 40, medium up to 160, large above", () => {
    expect(whisperSize(1)).toBe("small");
    expect(whisperSize(40)).toBe("small");
    expect(whisperSize(41)).toBe("medium");
    expect(whisperSize(160)).toBe("medium");
    expect(whisperSize(161)).toBe("large");
    expect(whisperSize(MAX_CHAT_TEXT)).toBe("large");
  });

  it("a neighbour message adds the two seats, a bucket and an id, which everyone sees", () => {
    const s0 = seatedGame();
    const s = must(s0, as("p1"), send("neighbour", "psst", "p2"));
    const whisper = { id: s0.version + 1, from: "s1", to: "s2", size: "small" };
    expect(s.public.whispers).toEqual([whisper]);
    expect(s.version).toBe(whisper.id);
    for (const viewer of VIEWERS) {
      expect(view(s, viewer).public.whispers, viewer).toEqual([whisper]);
    }
  });

  it("sizes by the cleaned text, counted in characters", () => {
    let s = seatedGame();
    s = run(
      s,
      [as("p1"), send("neighbour", `   ${"a".repeat(40)}   ${ZWSP}`, "p2")],
      [as("p2"), send("neighbour", "😀".repeat(41), "p1")],
      [as("p2"), send("neighbour", "b".repeat(161), "p3")],
    );
    expect(s.public.whispers.map((w) => [w.from, w.to, w.size])).toEqual([
      ["s1", "s2", "small"],
      ["s2", "s1", "medium"],
      ["s2", "s3", "large"],
    ]);
  });

  it("by night as by day", () => {
    let s = must(seatedGame(), as("st"), { type: "setPhase", time: "night" });
    s = must(s, as("p3"), send("neighbour", "awake?", "p2"));
    expect(s.public.whispers).toMatchObject([{ from: "s3", to: "s2" }]);
    expect(view(s, "p1").public.whispers).toEqual(s.public.whispers);
  });

  it("messages to or from a storyteller, public and spectator-room messages add none", () => {
    for (const time of ["day", "night"] as const) {
      let s = must(seatedGame(), as("st"), { type: "setPhase", time });
      s = run(
        s,
        [as("p1"), send("storyteller", "I am the Empath")],
        [as("st"), send("storyteller", "you learn 1", "p1")],
        [as("p1"), send("public", "hello all")],
        [as("st"), send("public", "dusk soon")],
        [as("spec"), send("spectators", "ooh")],
        [as("st"), send("spectators", "shh")],
      );
      expect(s.public.whispers, time).toEqual([]);
      for (const viewer of VIEWERS) {
        expect(view(s, viewer).public.whispers).toEqual([]);
      }
    }
  });

  it("keeps the newest MAX_WHISPERS", () => {
    let s = seatedGame();
    for (let i = 0; i < MAX_WHISPERS + 3; i++) {
      s = must(s, as("p1"), send("neighbour", `m${i}`, "p2"));
    }
    expect(s.public.whispers).toHaveLength(MAX_WHISPERS);
    const ids = s.public.whispers.map((w) => w.id);
    expect(ids.at(-1)).toBe(s.version);
    expect([...ids].sort((a, b) => a - b)).toEqual(ids);
  });

  it("a removed seat takes its whispers with it; a new game starts with none", () => {
    let s = run(
      seatedGame(),
      [as("p1"), send("neighbour", "one", "p2")],
      [as("p3"), send("neighbour", "two", "p2")],
    );
    const removed = must(s, as("st"), {
      type: "removeSeat",
      seat: "s1",
      unseat: true,
    });
    expect(removed.public.whispers).toMatchObject([{ from: "s3", to: "s2" }]);
    s = must(s, as("st"), { type: "resetGame" });
    expect(s.public.whispers).toEqual([]);
  });

  it("a game saved before whispers loads with none", () => {
    const saved = seatedGame();
    delete (saved.public as Partial<GameState["public"]>).whispers;
    expect(normalizeState(saved).public.whispers).toEqual([]);
  });
});
