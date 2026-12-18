import { describe, expect, it, vi } from "vitest";
import { computed, ref } from "vue";
import FocusView, { ROOM_GRID_MAX } from "@/components/FocusView.vue";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

// The focus view (#129): the people in your private chat large in the
// centre, the town square dimmed behind; a public room as a grid of up to
// six; just you when you're alone there (#188); nothing in the town square.

vi.mock("@/game/voice/index.ts", async (original) => {
  const real = await original();
  const voice = real.useVoice();
  return {
    ...real,
    useVoice: () => ({
      ...voice,
      available: computed(() => true),
      speaking: computed(() => new Set()),
      videos: computed(() => ({})),
      state: ref({ muted: false, mutedMics: [] }),
      setFocused: vi.fn(),
    }),
  };
});

const run = (state, ...steps) =>
  steps.reduce((s, [who, command]) => must(s, as(who), command), state);

const shown = (wrapper) =>
  wrapper
    .findAll('[data-test="focus-person"]')
    .map((w) => w.attributes("data-member"));

describe("the focus view", () => {
  it("isn't there in the town square", () => {
    const { wrapper } = mountWithGame(FocusView, {
      state: seatedGame(),
      me: "p1",
    });
    expect(wrapper.find('[data-test="focus-view"]').exists()).toBe(false);
  });

  it("shows the people in your private chat, you first", () => {
    const s = run(
      seatedGame(),
      ["p2", { type: "startConversation", with: ["p1"] }],
      ["p1", { type: "respondToInvite", invite: "i6", accept: true }],
    );
    const { wrapper } = mountWithGame(FocusView, { state: s, me: "p1" });
    expect(
      wrapper.find('[data-test="focus-view"]').attributes("data-place"),
    ).toBe("chat");
    expect(shown(wrapper)).toEqual(["p1", "p2"]);
    expect(wrapper.find('[data-test="focus-dim"]').exists()).toBe(true);
    // p3, in the square, sees no focus view
    const other = mountWithGame(FocusView, { state: s, me: "p3" });
    expect(shown(other.wrapper)).toEqual([]);
  });

  it("shows each person's pronouns on their tile (#307)", () => {
    let s = run(
      seatedGame(),
      ["p2", { type: "startConversation", with: ["p1"] }],
      ["p1", { type: "respondToInvite", invite: "i6", accept: true }],
    );
    s = must(
      s,
      { kind: "system" },
      { type: "setMemberPronouns", member: "p2", pronouns: "xe/xem" },
    );
    const { wrapper } = mountWithGame(FocusView, { state: s, me: "p1" });
    const tile = (id) => wrapper.find(`[data-member="${id}"]`);
    expect(tile("p2").find('[data-test="tile-pronouns"]').text()).toBe(
      "xe/xem",
    );
    expect(tile("p1").find('[data-test="tile-pronouns"]').exists()).toBe(false);
  });

  it("shows just you while you're alone in a chat or a room (#188)", () => {
    const s = run(seatedGame(), [
      "p2",
      { type: "startConversation", with: ["p1"] },
    ]);
    const { wrapper } = mountWithGame(FocusView, { state: s, me: "p2" });
    expect(shown(wrapper)).toEqual(["p2"]);
    const room = run(seatedGame(), [
      "p3",
      { type: "enterRoom", room: "tower" },
    ]);
    const alone = mountWithGame(FocusView, { state: room, me: "p3" });
    expect(shown(alone.wrapper)).toEqual(["p3"]);
  });

  it("a public room is a grid of at most six", () => {
    let s = seatedGame();
    for (let i = 4; i <= 9; i++) {
      s = must(
        s,
        { kind: "system" },
        {
          type: "addMember",
          member: { id: `p${i}`, kind: "player", name: `P${i}` },
        },
      );
    }
    for (const p of ["p1", "p2", "p3", "p4", "p5", "p6", "p7", "p8"]) {
      s = run(s, [p, { type: "enterRoom", room: "tower" }]);
    }
    const { wrapper } = mountWithGame(FocusView, { state: s, me: "p8" });
    const people = shown(wrapper);
    expect(people).toHaveLength(ROOM_GRID_MAX);
    expect(people[0]).toBe("p8");
    expect(
      wrapper.find('[data-test="focus-view"]').attributes("data-place"),
    ).toBe("room");
  });
});
