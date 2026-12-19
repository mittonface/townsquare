import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { computed, nextTick, ref } from "vue";
import Player from "@/components/Player.vue";
import TownSquare from "@/components/TownSquare.vue";
import StorytellerBar from "@/components/StorytellerBar.vue";
import FocusView from "@/components/FocusView.vue";
import VoiceVolumeControl from "@/components/VoiceVolumeControl.vue";
import { VOLUMES_KEY, resetVoiceVolumes } from "@/game/voice/volumes.ts";
import { useAccountStore } from "@/stores/account.ts";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

// Per-person voice volume (#306): a 0–200% slider and a mute for each other
// person, in the seat menu of every occupied seat and on the storytellers'
// and focus view's tiles. Kept in this browser only, for the signed-in
// account; never depends on whether you hear that person now (night
// privacy: it must look the same for a player with the storyteller).

const available = ref(true);
vi.mock("@/game/voice/index.ts", async (original) => {
  const real = await original();
  const voice = real.useVoice();
  return {
    ...real,
    useVoice: () => ({
      ...voice,
      available: computed(() => available.value),
      speaking: computed(() => new Set()),
      videos: computed(() => ({})),
      state: ref({ muted: false, mutedMics: [] }),
      setFocused: vi.fn(),
    }),
  };
});
vi.mock("@/game/session.ts", async (original) => ({
  ...(await original()),
  useSession: () => ({ state: ref({ mode: "remote" }) }),
}));

const run = (state, ...steps) =>
  steps.reduce((s, [who, command]) => must(s, as(who), command), state);

/** Mount, signed in as `me` (account id = member id). */
function mountAs(component, options) {
  const mounted = mountWithGame(component, {
    mount: { global: { mocks: { $dialog: { toast: vi.fn() } } } },
    ...options,
  });
  if (options.me) useAccountStore().account = { id: options.me };
  return mounted;
}

const seat = (wrapper, s) =>
  wrapper.findAllComponents(Player).find((p) => p.props("seat") === s);

async function openMenu(player) {
  await player.find('[data-test="seat-name"]').trigger("click");
}

const saved = () => JSON.parse(localStorage.getItem(VOLUMES_KEY) ?? "null");

beforeEach(() => {
  available.value = true;
  localStorage.clear();
  resetVoiceVolumes();
});
afterEach(() => {
  localStorage.clear();
  document.body.innerHTML = "";
});

describe("the seat menu's volume control (#306)", () => {
  it("is in the menu of another player's seat, not your own nor an empty one", async () => {
    const state = must(seatedGame(), as("st"), { type: "addSeat" });
    const { wrapper } = mountAs(TownSquare, { state, me: "p1" });
    for (const [s, shown] of [
      ["s1", false], // yours
      ["s2", true],
      ["s3", true],
      ["s5", false], // empty
    ]) {
      const p = seat(wrapper, s);
      await openMenu(p);
      expect(p.find('[data-test="seat-volume"]').exists(), s).toBe(shown);
    }
  });

  it("is there for storytellers and spectators too, and not without voice", async () => {
    for (const me of ["st", "spec"]) {
      const { wrapper } = mountAs(TownSquare, { state: seatedGame(), me });
      const p = seat(wrapper, "s2");
      await openMenu(p);
      expect(p.find('[data-test="seat-volume"]').exists(), me).toBe(true);
    }
    available.value = false;
    const { wrapper } = mountAs(TownSquare, { state: seatedGame(), me: "p1" });
    const p = seat(wrapper, "s2");
    await openMenu(p);
    expect(p.find('[data-test="seat-menu"]').exists()).toBe(true);
    expect(p.find('[data-test="seat-volume"]').exists()).toBe(false);
  });

  it("looks the same at night for a player with the storyteller and one in the town square", async () => {
    // the storyteller took p2 into a private chat; p3 stays with us (p1)
    const night = run(
      seatedGame(),
      ["st", { type: "setPhase", time: "night" }],
      ["st", { type: "startConversation", with: ["p2"] }],
      ["p2", { type: "respondToInvite", invite: "i6", accept: true }],
    );
    const { wrapper } = mountAs(TownSquare, { state: night, me: "p1" });
    const markup = {};
    for (const s of ["s2", "s3"]) {
      const p = seat(wrapper, s);
      await openMenu(p);
      const control = p.find('[data-test="seat-volume"]');
      expect(control.exists(), s).toBe(true);
      // the same but for whose it is
      const occupant = s === "s2" ? "p2" : "p3";
      const name = p.find('[data-test="seat-label"]').text();
      markup[s] = control
        .html()
        .replaceAll(occupant, "WHO")
        .replaceAll(name, "NAME");
    }
    expect(markup.s2).toBe(markup.s3);
  });

  it("sets the volume, saved for this account only, and marks a mute on the seat", async () => {
    const { wrapper } = mountAs(TownSquare, { state: seatedGame(), me: "p1" });
    const p = seat(wrapper, "s2");
    await openMenu(p);
    const slider = p.find('[data-test="voice-volume-slider"]');
    expect(slider.element.value).toBe("100");
    expect(slider.attributes()).toMatchObject({
      min: "0",
      max: "200",
      step: "5",
      "aria-valuetext": "100%",
    });
    await slider.setValue("150");
    expect(saved()).toEqual({ v: 1, by: { p1: { p2: 150 } } });
    expect(p.find('[data-test="voice-volume-reset"]').text()).toBe("150%");
    expect(slider.attributes("aria-valuetext")).toBe("150%");
    // the menu stays open while sliding
    expect(p.find('[data-test="seat-menu"]').exists()).toBe(true);
    expect(p.find('[data-test="seat-muted-by-me"]').exists()).toBe(false);

    const mute = p.find('[data-test="voice-volume-mute"]');
    await mute.trigger("click");
    expect(mute.attributes("aria-pressed")).toBe("true");
    expect(saved().by.p1.p2).toBe(0);
    expect(p.find('[data-test="seat-muted-by-me"]').exists()).toBe(true);
    // unmuting goes back to 150%
    await mute.trigger("click");
    expect(saved().by.p1.p2).toBe(150);
    // and the percentage resets to 100%
    await p.find('[data-test="voice-volume-reset"]').trigger("click");
    expect(saved()).toBeNull();
  });

  it("shows the muted-for-you mark to you only, from this browser", async () => {
    localStorage.setItem(
      VOLUMES_KEY,
      JSON.stringify({ v: 1, by: { p1: { p2: 0 } } }),
    );
    const mine = mountAs(TownSquare, { state: seatedGame(), me: "p1" });
    await nextTick();
    expect(
      seat(mine.wrapper, "s2").find('[data-test="seat-muted-by-me"]').exists(),
    ).toBe(true);
    resetVoiceVolumes();
    const theirs = mountAs(TownSquare, { state: seatedGame(), me: "p3" });
    await nextTick();
    expect(
      seat(theirs.wrapper, "s2")
        .find('[data-test="seat-muted-by-me"]')
        .exists(),
    ).toBe(false);
  });

  it("closes with the menu on Escape", async () => {
    const { wrapper } = mountAs(TownSquare, { state: seatedGame(), me: "p1" });
    const p = seat(wrapper, "s2");
    await openMenu(p);
    await p.find('[data-test="voice-volume-slider"]').trigger("keydown", {
      key: "Escape",
    });
    expect(p.find('[data-test="seat-menu"]').exists()).toBe(false);
  });
});

describe("the control itself", () => {
  it("resets on double-click and labels itself for screen readers", async () => {
    const { wrapper } = mountAs(VoiceVolumeControl, {
      state: seatedGame(),
      me: "p1",
      props: { identity: "p2", name: "Bob" },
    });
    expect(wrapper.attributes("aria-label")).toBe(
      "Volume of Bob, for you only",
    );
    const slider = wrapper.find('[data-test="voice-volume-slider"]');
    expect(slider.attributes("aria-label")).toBe("Volume of Bob");
    await slider.setValue("35");
    expect(saved().by.p1.p2).toBe(35);
    await slider.trigger("dblclick");
    expect(saved()).toBeNull();
    expect(wrapper.text()).toContain("Only you hear this change.");
  });
});

describe("tiles (#306)", () => {
  it("puts a volume button on other storytellers' tiles, not your own", async () => {
    const { wrapper } = mountAs(StorytellerBar, {
      state: seatedGame(),
      me: "p1",
    });
    const button = wrapper.find('[data-test="tile-volume-toggle"]');
    expect(button.exists()).toBe(true);
    await button.trigger("click");
    const popover = document.body.querySelector(
      '[data-test="tile-volume-popover"]',
    );
    expect(popover).not.toBeNull();
    const slider = popover.querySelector('[data-test="voice-volume-slider"]');
    slider.value = "180";
    slider.dispatchEvent(new Event("input"));
    expect(saved().by.p1.st).toBe(180);
    // Escape closes it
    popover.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true }),
    );
    await nextTick();
    expect(
      document.body.querySelector('[data-test="tile-volume-popover"]'),
    ).toBeNull();

    const own = mountAs(StorytellerBar, { state: seatedGame(), me: "st" });
    expect(own.wrapper.find('[data-test="tile-volume"]').exists()).toBe(false);
  });

  it("closes the popover on a click elsewhere", async () => {
    const { wrapper } = mountAs(StorytellerBar, {
      state: seatedGame(),
      me: "p1",
    });
    await wrapper.find('[data-test="tile-volume-toggle"]').trigger("click");
    expect(
      document.body.querySelector('[data-test="tile-volume-popover"]'),
    ).not.toBeNull();
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await nextTick();
    expect(
      document.body.querySelector('[data-test="tile-volume-popover"]'),
    ).toBeNull();
  });

  it("puts one on the others' tiles in the focus view", () => {
    const s = run(
      seatedGame(),
      ["p2", { type: "startConversation", with: ["p1"] }],
      ["p1", { type: "respondToInvite", invite: "i6", accept: true }],
    );
    const { wrapper } = mountAs(FocusView, { state: s, me: "p1" });
    const ids = wrapper
      .findAll('[data-test="tile-volume"]')
      .map((w) => w.attributes("data-identity"));
    expect(ids).toEqual(["p2"]);
  });
});
