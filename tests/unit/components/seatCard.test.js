import { describe, expect, it, vi } from "vitest";
import { computed, nextTick, ref } from "vue";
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

  it("sizes the cards relative to the circle, so a rotation or resize rescales them (#168)", () => {
    const { wrapper } = mountWithGame(TownSquare, { state: seatedGame() });
    const style = wrapper.find(".circle > li").attributes("style");
    // times this browser's Camera Size (#279)
    expect(style).toMatch(
      /--card-want: calc\([\d.]+ \* var\(--camera-scale, 1\) \* var\(--side\) \/ 100\)/,
    );
  });

  it("puts this browser's camera and token sizes on the circle (#279)", async () => {
    const { wrapper, ui } = mountWithGame(TownSquare, { state: seatedGame() });
    const circle = () => wrapper.find(".circle").attributes("style");
    expect(circle()).toContain("--camera-scale: 1");
    expect(circle()).toContain("--token-scale: 1");
    ui.setCameraSize(130);
    ui.setTokenSize(70);
    await nextTick();
    expect(circle()).toContain("--camera-scale: 1.3");
    expect(circle()).toContain("--token-scale: 0.7");
    localStorage.clear();
  });

  it("places each seat on the circle, with its label above in the top half", () => {
    const { wrapper } = mountWithGame(TownSquare, { state: seatedGame() });
    const lis = wrapper.findAll(".circle > li");
    expect(lis).toHaveLength(4);
    // seat 1 at the top: label above, token below the card
    expect(lis[0].classes()).toContain("label-above");
    expect(lis[0].attributes("style")).toContain("--y: -1");
    expect(lis[0].attributes("style")).toContain("--token-y: 1");
    // its reminders run straight down, towards the centre (#369)
    expect(lis[0].attributes("style")).toContain("--in-y: 1");
    // seat 2 on the right: label below, token on the card's left
    expect(lis[1].classes()).toContain("label-below");
    expect(lis[1].attributes("style")).toContain("--token-x: -1");
    expect(lis[1].attributes("style")).toContain("--in-x: -1");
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

// #246: a card dims while the viewer's view places its player away from the
// town square, in a private chat or a public room; never from raw state, so
// a player with the storyteller at night doesn't dim for other players.
describe("seat cards away from the town square (#246)", () => {
  const run = (state, ...steps) =>
    steps.reduce((s, [who, command]) => must(s, as(who), command), state);
  const away = (state, me, seat) =>
    card(mountWithGame(TownSquare, { state, me }).wrapper, seat).attributes(
      "data-away",
    );

  it("dims a player in a public room or a private chat by day, until they come back", () => {
    const inRoom = run(seatedGame(), [
      "p1",
      { type: "enterRoom", room: "tower" },
    ]);
    expect(away(inRoom, "p2", "s1")).toBe("true");
    expect(away(inRoom, "st", "s1")).toBe("true");
    // not your own card, nor anyone still in the square
    expect(away(inRoom, "p1", "s1")).toBe("false");
    expect(away(inRoom, "p1", "s2")).toBe("false");
    const back = run(inRoom, ["p1", { type: "leaveConversation" }]);
    expect(away(back, "p2", "s1")).toBe("false");

    const chatting = run(
      seatedGame(),
      ["p1", { type: "startConversation", with: ["p2"] }],
      ["p2", { type: "respondToInvite", invite: "i6", accept: true }],
    );
    expect(away(chatting, "p3", "s1")).toBe("true");
    expect(away(chatting, "p3", "s2")).toBe("true");
    expect(away(chatting, "p3", "s3")).toBe("false");
  });

  it("doesn't dim a player with the storyteller at night for other players", () => {
    const night = run(
      seatedGame(),
      ["st", { type: "setPhase", time: "night" }],
      ["st", { type: "startConversation", with: ["p1"] }],
      ["p1", { type: "respondToInvite", invite: "i6", accept: true }],
    );
    expect(away(night, "p2", "s1")).toBe("false");
    expect(away(night, "p3", "s1")).toBe("false");
    // the storyteller, and a spectator (who may listen in on any chat, and
    // whom no player sees), are shown where they are
    expect(away(night, "st", "s1")).toBe("true");
    expect(away(night, "spec", "s1")).toBe("true");
  });

  it("marks the away card with a class that dims its picture", () => {
    const inRoom = run(seatedGame(), [
      "p1",
      { type: "enterRoom", room: "tower" },
    ]);
    const { wrapper } = mountWithGame(TownSquare, { state: inRoom, me: "p2" });
    expect(card(wrapper, "s1").classes()).toContain("dimmed");
    expect(card(wrapper, "s2").classes()).not.toContain("dimmed");
  });
});
