import { describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import StorytellerBar from "@/components/StorytellerBar.vue";
import {
  as,
  must,
  mountWithGame,
  seatedGame,
  SYSTEM,
} from "../../helpers/game.ts";

// The storytellers' camera tiles (#129) and, in invite mode, the bubble that
// invites a storyteller to a private chat, day or night (#132).

const live = ref(true);
vi.mock("@/game/session.ts", async (original) => ({
  ...(await original()),
  useSession: () => ({
    state: ref({
      get mode() {
        return live.value ? "remote" : "local";
      },
    }),
  }),
}));

const run = (state, ...steps) =>
  steps.reduce((s, [who, command]) => must(s, as(who), command), state);

const night = () =>
  run(seatedGame(), ["st", { type: "setPhase", time: "night" }]);

const mountBar = (options) =>
  mountWithGame(StorytellerBar, {
    mount: { global: { mocks: { $dialog: { toast: vi.fn() } } } },
    ...options,
  });

describe("the storyteller bar", () => {
  it("shows a storyteller's pronouns after their name, as text (#307)", () => {
    const pronouns = '<b onclick="x()">she</b>/her';
    const state = must(seatedGame(), SYSTEM, {
      type: "setMemberPronouns",
      member: "st",
      pronouns,
    });
    const { wrapper } = mountBar({ state, me: "p1" });
    const tile = wrapper.find('[data-test="storyteller-tile"]');
    const shown = tile.find('[data-test="tile-pronouns"]');
    expect(shown.text()).toBe(pronouns);
    expect(shown.find("b").exists()).toBe(false);
    expect(tile.find(".name").text()).toBe("Storyteller");
    // none: nothing shown
    const { wrapper: plain } = mountBar({ state: seatedGame(), me: "p1" });
    expect(plain.find('[data-test="tile-pronouns"]').exists()).toBe(false);
  });

  it("shows a storyteller's raised hand (#277) on their tile to everyone, day and night", async () => {
    const twoStorytellers = () => {
      const s = run(seatedGame(), [
        "st",
        { type: "requestPromotion", member: "spec" },
      ]);
      return run(
        s,
        [
          "spec",
          {
            type: "respondToPromotion",
            request: s.requests[0].id,
            accept: true,
          },
        ],
        ["spec", { type: "raiseStorytellerHand", raised: true }],
      );
    };
    const hands = (wrapper) =>
      wrapper
        .findAll('[data-test="storyteller-tile"]')
        .map((t) => [
          t.attributes("data-identity"),
          t.attributes("data-hand"),
          t.find('[data-test="storyteller-hand"]').exists(),
        ]);
    for (const state of [
      twoStorytellers(),
      run(twoStorytellers(), ["st", { type: "setPhase", time: "night" }]),
    ]) {
      for (const me of ["p1", "st", "spec"]) {
        const { wrapper } = mountBar({ state, me });
        expect(hands(wrapper), me).toEqual([
          ["st", "down", false],
          ["spec", "up", true],
        ]);
        expect(
          wrapper
            .find('[data-test="storyteller-hand"]')
            .attributes("aria-label"),
        ).toBe("Spectator raised their hand");
      }
    }
    // a spectator who isn't a storyteller sees it too
    const up = run(seatedGame(), [
      "st",
      { type: "raiseStorytellerHand", raised: true },
    ]);
    expect(hands(mountBar({ state: up, me: "spec" }).wrapper)).toEqual([
      ["st", "up", true],
    ]);
    // and lowered with everyone's
    const down = run(up, ["st", { type: "lowerHands" }]);
    expect(hands(mountBar({ state: down, me: "spec" }).wrapper)).toEqual([
      ["st", "down", false],
    ]);
  });

  it("shows a tile for each storyteller in a live game, with a placeholder while the camera is off", () => {
    live.value = true;
    const { wrapper } = mountBar({ state: seatedGame(), me: "p1" });
    const tiles = wrapper.findAll('[data-test="storyteller-tile"]');
    expect(tiles).toHaveLength(1);
    expect(tiles[0].attributes("data-live")).toBe("false");
    expect(tiles[0].text()).toContain("Storyteller");
    // camera off: their avatar, or by default their initial (#150)
    expect(tiles[0].find('[data-test="avatar-default"]').text()).toBe("S");
    // no invite bubble outside invite mode
    expect(wrapper.find('[data-test="storyteller-invite"]').exists()).toBe(
      false,
    );
  });

  it("isn't there offline", () => {
    live.value = false;
    const { wrapper } = mountBar({ state: seatedGame(), me: "st" });
    expect(wrapper.find('[data-test="storyteller-bar"]').exists()).toBe(false);
    live.value = true;
  });

  for (const [when, state] of [
    ["by day", seatedGame],
    ["at night", night],
  ]) {
    it(`in invite mode a player invites the storyteller ${when}`, async () => {
      const { wrapper, client } = mountBar({
        state: state(),
        me: "p1",
        ui: { isInviting: true },
      });
      const bubble = wrapper.find('[data-test="storyteller-invite-voice"]');
      expect(bubble.exists()).toBe(true);
      await bubble.trigger("click");
      await new Promise((r) => setTimeout(r));
      const view = client.view.value;
      expect(view.conversations.invites).toEqual([
        expect.objectContaining({ from: "p1", to: "st" }),
      ]);
    });
  }

  it("offers no bubble to the storyteller themselves, or to spectators", () => {
    for (const me of ["st", "spec"]) {
      const { wrapper } = mountBar({
        state: seatedGame(),
        me,
        ui: { isInviting: true },
      });
      expect(
        wrapper.find('[data-test="storyteller-invite"]').exists(),
        me,
      ).toBe(false);
    }
  });
});
