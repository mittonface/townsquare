import { describe, expect, it, vi } from "vitest";
import { computed, ref } from "vue";
import TownSquare from "@/components/TownSquare.vue";
import Player from "@/components/Player.vue";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

// The seat cards (#148): an upright card per seat with the camera, or a
// placeholder: the chair only for an empty seat, the player's initial for a
// taken one; the token on the side facing the centre; the label above or
// below.

// the voice state, set by hand: Bob's microphone is muted
const voiceState = ref({ muted: false, mutedMics: ["p2"] });
vi.mock("@/game/voice/index.ts", async (original) => {
  const real = await original();
  const voice = real.useVoice();
  return {
    ...real,
    useVoice: () => ({
      ...voice,
      speaking: computed(() => new Set()),
      videos: computed(() => ({})),
      state: voiceState,
    }),
  };
});

const card = (wrapper, seat) =>
  wrapper
    .findAllComponents(Player)
    .find((p) => p.props("seat") === seat)
    .find("[data-seat-card]");

describe("seat cards", () => {
  it("shows the chair only on empty seats, and a taken seat's initial", () => {
    let state = must(seatedGame(), as("st"), { type: "addSeat" }); // s5
    const { wrapper } = mountWithGame(TownSquare, { state, me: "p2" });
    // s1 Alice, taken, camera off: her initial, never the chair
    expect(card(wrapper, "s1").attributes("data-seat-card")).toBe("taken");
    expect(
      card(wrapper, "s1").find('[data-test="avatar-default"]').text(),
    ).toBe("A");
    expect(card(wrapper, "s1").find(".chair").exists()).toBe(false);
    // s4 (labelled Dan, nobody in it) and s5: the chair, a button to sit
    for (const seat of ["s4", "s5"]) {
      expect(card(wrapper, seat).attributes("data-seat-card")).toBe("empty");
      expect(card(wrapper, seat).find(".chair").exists()).toBe(true);
    }
    expect(card(wrapper, "s5").find('[data-test="claim-seat"]').exists()).toBe(
      true,
    );
  });

  it("shows a taken seat's avatar while the camera is off", () => {
    const avatar = {
      src: "/static/avatars/raven.svg",
      still: "/static/avatars/raven.svg",
    };
    const state = must(
      seatedGame(),
      { kind: "system" },
      { type: "setMemberAvatar", member: "p1", avatar },
    );
    const { wrapper } = mountWithGame(TownSquare, { state, me: "p2" });
    const picture = card(wrapper, "s1").find('[data-test="avatar-image"]');
    expect(picture.attributes("data-src")).toBe(avatar.src);
    expect(card(wrapper, "s1").find(".chair").exists()).toBe(false);
  });

  it("sizes the cards by the shorter side, following a rotation (#168)", async () => {
    const { wrapper, layout } = mountWithGame(TownSquare, {
      state: seatedGame(),
    });
    layout.viewport = { w: 1400, h: 900 };
    await wrapper.vm.$nextTick();
    const first = () => wrapper.find(".circle > li").attributes("style");
    expect(first()).toMatch(/--card: [\d.]+vh/);
    // the phone turns upright: the layout store sees the resize
    layout.viewport = { w: 400, h: 850 };
    await wrapper.vm.$nextTick();
    expect(first()).toMatch(/--card: [\d.]+vw/);
  });

  it("places each seat on the ellipse, with its label above in the top half", () => {
    const { wrapper } = mountWithGame(TownSquare, { state: seatedGame() });
    const lis = wrapper.findAll(".circle > li");
    expect(lis).toHaveLength(4);
    // seat 1 at the top: label above, token below the card
    expect(lis[0].classes()).toEqual(
      expect.arrayContaining(["label-above", "inward-bottom"]),
    );
    expect(lis[0].attributes("style")).toContain("--y: -1");
    // seat 2 on the right: label below, token on the card's left
    expect(lis[1].classes()).toEqual(
      expect.arrayContaining(["label-below", "inward-left"]),
    );
    expect(lis[2].classes()).toContain("inward-top");
  });

  it("shows a muted microphone in the label", async () => {
    const { wrapper } = mountWithGame(Player, {
      state: seatedGame(),
      me: "p1",
      props: { seat: "s1" },
    });
    expect(wrapper.find('[data-test="seat-mic-off"]').exists()).toBe(false);
    const bob = mountWithGame(Player, {
      state: seatedGame(),
      me: "p1",
      props: { seat: "s2" },
    });
    expect(bob.wrapper.find('[data-test="seat-mic-off"]').exists()).toBe(true);
  });

  it("keeps the reminders, the invite overlay and the menu on the card", async () => {
    let state = must(seatedGame(), as("st"), {
      type: "addReminder",
      seat: "s2",
      reminder: { roleId: "imp", text: "Dead" },
    });
    // the storyteller: they see the reminders and may message anyone
    const { wrapper, ui } = mountWithGame(Player, {
      state,
      me: "st",
      props: { seat: "s2" },
    });
    expect(wrapper.findAll(".reminders .reminder:not(.add)")).toHaveLength(1);
    ui.isInviting = true;
    await wrapper.vm.$nextTick();
    expect(
      wrapper.find('[data-seat-card] [data-test="seat-invite"]').exists(),
    ).toBe(true);
    await wrapper.find(".player > .name").trigger("click");
    expect(wrapper.find(".player .menu").exists()).toBe(true);
  });
});
