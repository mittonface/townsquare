import { describe, expect, it, vi } from "vitest";
import { computed, ref } from "vue";
import TownSquare from "@/components/TownSquare.vue";
import Player from "@/components/Player.vue";
import { useGame } from "@/game/plugin.ts";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

// Night privacy (#303): at night a player sees nobody else's microphone
// status (mic-off icon, speaking ring), so the seats of a player with the
// storyteller and one in the town square look the same. The voice state
// goes through the app's own filter (visibleVoice) with the mounted game's
// view, as in createVoice.

// the voice client's state, set by hand
const raw = ref({ muted: true, mutedMics: [], speaking: [] });
vi.mock("@/game/voice/index.ts", async (original) => {
  const real = await original();
  const voice = real.useVoice();
  return {
    ...real,
    useVoice: () => ({
      ...voice,
      ...real.visibleVoice(raw, useGame().view),
      videos: computed(() => ({})),
    }),
  };
});

const run = (state, ...steps) =>
  steps.reduce((s, [who, command]) => must(s, as(who), command), state);

/** Each seat's mic-off icon and speaking ring, as `me` sees them. */
const seats = (state, me) =>
  Object.fromEntries(
    mountWithGame(TownSquare, { state, me })
      .wrapper.findAllComponents(Player)
      .map((p) => [
        p.props("seat"),
        {
          micOff: p.find('[data-test="seat-mic-off"]').exists(),
          speaking: p.attributes("data-speaking"),
        },
      ]),
  );

// night; the storyteller has taken p2 (Bob) into a private chat, p3 (Cat)
// stays in the town square with us (p1, Alice)
const night = () =>
  run(
    seatedGame(),
    ["st", { type: "setPhase", time: "night" }],
    ["st", { type: "startConversation", with: ["p2"] }],
    ["p2", { type: "respondToInvite", invite: "i6", accept: true }],
  );

describe("others' microphone status at night (#303)", () => {
  it("looks the same for a player with the storyteller and one in the town square", () => {
    // what our voice client last knew: Cat muted and talking, Bob's
    // microphone not received any more (even a client that cleared his flag)
    for (const state of [
      { mutedMics: ["p3"], speaking: ["p3", "p1"] },
      { mutedMics: ["p2", "p3"], speaking: ["p3", "p1"] },
      { mutedMics: [], speaking: [] },
    ]) {
      raw.value = { muted: true, ...state };
      const shown = seats(night(), "p1");
      expect(shown.s2).toEqual(shown.s3);
      expect(shown.s2).toEqual({ micOff: false, speaking: "false" });
      // our own status stays: muted, and talking when we are
      expect(shown.s1.micOff).toBe(true);
    }
    raw.value = { muted: false, mutedMics: [], speaking: ["p1"] };
    expect(seats(night(), "p1").s1).toEqual({
      micOff: false,
      speaking: "true",
    });
  });

  it("hides it from spectators too, and shows it again at dawn", () => {
    raw.value = { muted: true, mutedMics: ["p3"], speaking: ["p3"] };
    const spec = seats(night(), "spec");
    expect(spec.s3).toEqual({ micOff: false, speaking: "false" });
    const dawn = run(night(), ["st", { type: "setPhase", time: "day" }]);
    expect(seats(dawn, "p1").s3).toEqual({ micOff: true, speaking: "true" });
  });

  it("still shows it to the storyteller", () => {
    raw.value = { muted: true, mutedMics: ["p3"], speaking: ["p3"] };
    expect(seats(night(), "st").s3).toEqual({ micOff: true, speaking: "true" });
  });
});
