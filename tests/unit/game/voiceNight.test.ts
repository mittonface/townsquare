// Night privacy (#303, src/game/voice/index.ts forViewer): at night only a
// storyteller sees anyone else's microphone status.
import { describe, expect, it } from "vitest";
import { nextTick, shallowRef } from "vue";
import {
  forViewer,
  hidesOthersMics,
  visibleVoice,
  type VoiceState,
} from "@/game/voice";
import type { GameView } from "../../../engine/index.ts";

type Viewed = Pick<GameView, "public" | "me" | "voice">;

const viewAs = (
  kind: "player" | "storyteller" | "spectator" | null,
  time: "day" | "night",
  identity: string | null = "p1",
): Viewed =>
  ({
    public: { phase: { time, number: 1 } },
    me: kind ? { id: "p1", kind } : null,
    voice: identity === null ? null : { identity },
  }) as unknown as Viewed;

const raw = (over: Partial<VoiceState> = {}): VoiceState =>
  ({
    status: "on",
    muted: true,
    mutedMics: ["p2", "st"],
    speaking: ["p2", "p1", "st"],
    ...over,
  }) as VoiceState;

describe("forViewer", () => {
  it("passes the state through by day, untouched", () => {
    const state = raw();
    for (const kind of ["player", "storyteller", "spectator", null] as const) {
      expect(forViewer(state, viewAs(kind, "day"))).toBe(state);
    }
  });

  it("hides others' mic-off flags and speaking at night, keeping our own", () => {
    for (const kind of ["player", "spectator", null] as const) {
      expect(hidesOthersMics(viewAs(kind, "night"))).toBe(true);
      const shown = forViewer(raw(), viewAs(kind, "night"));
      expect(shown.mutedMics).toEqual([]);
      expect(shown.speaking).toEqual(["p1"]);
      expect(shown.muted).toBe(true); // our own microphone
    }
    // a spectator's identity is a listener id: nobody else's ring shows
    expect(
      forViewer(raw(), viewAs("spectator", "night", "listener:x")).speaking,
    ).toEqual([]);
    expect(forViewer(raw(), viewAs(null, "night", null)).speaking).toEqual([]);
  });

  it("keeps showing them to a storyteller at night", () => {
    const state = raw();
    expect(hidesOthersMics(viewAs("storyteller", "night"))).toBe(false);
    expect(forViewer(state, viewAs("storyteller", "night"))).toBe(state);
  });

  it("keeps the same object at night when nothing is hidden", () => {
    const state = raw({ mutedMics: [], speaking: ["p1"] });
    expect(forViewer(state, viewAs("player", "night"))).toBe(state);
  });
});

describe("visibleVoice", () => {
  it("follows the phase: hidden at nightfall, back at dawn", async () => {
    const state = shallowRef(raw());
    const view = shallowRef(viewAs("player", "day"));
    const shown = visibleVoice(state, view);
    expect([...shown.speaking.value]).toEqual(["p2", "p1", "st"]);
    expect(shown.state.value.mutedMics).toEqual(["p2", "st"]);
    view.value = viewAs("player", "night");
    await nextTick();
    expect([...shown.speaking.value]).toEqual(["p1"]);
    expect(shown.state.value.mutedMics).toEqual([]);
    // whatever the voice client learns at night stays hidden
    state.value = raw({ mutedMics: ["p3"], speaking: ["p3"] });
    expect(shown.state.value.mutedMics).toEqual([]);
    expect([...shown.speaking.value]).toEqual([]);
    view.value = viewAs("player", "day");
    expect(shown.state.value.mutedMics).toEqual(["p3"]);
  });
});
