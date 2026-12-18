// The storytellers' countdown (#245): the dialog that sets it and the
// display everyone sees.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";
import TimerDisplay from "@/components/TimerDisplay.vue";
import TimerModal from "@/components/modals/TimerModal.vue";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

const live = vi.hoisted(() => ({ state: null }));
vi.mock("@/game/session.ts", () => ({
  useSession: () => ({ state: live.state }),
}));

const sound = vi.hoisted(() => ({ play: vi.fn(() => true) }));
vi.mock("@/game/timer.ts", async (importOriginal) => ({
  ...(await importOriginal()),
  playTimesUpSound: sound.play,
}));

// our clock is 1000ms behind the server's
const OFFSET = 1000;
const NOW = 1_700_000_000_000;

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  live.state = ref({ clockOffset: OFFSET });
  sound.play.mockClear();
});
afterEach(() => vi.useRealTimers());

/** A game with a 90-second timer started on the server just now. */
const withTimer = (durationMs = 90_000) =>
  must(seatedGame(), as("st"), {
    type: "setTimer",
    durationMs,
    at: NOW + OFFSET,
  });

describe("TimerDisplay", () => {
  it("shows nothing without a timer", () => {
    const { wrapper } = mountWithGame(TimerDisplay, {
      state: seatedGame(),
      me: "p1",
    });
    expect(wrapper.find('[data-test="game-timer"]').exists()).toBe(false);
  });

  it("counts down on the server's clock, for players too", async () => {
    const { wrapper } = mountWithGame(TimerDisplay, {
      state: withTimer(),
      me: "p1",
    });
    expect(wrapper.find('[data-test="game-timer-time"]').text()).toBe("1:30");
    vi.advanceTimersByTime(31_000);
    await nextTick();
    expect(wrapper.find('[data-test="game-timer-time"]').text()).toBe("0:59");
    // only storytellers can cancel it
    expect(wrapper.find('[data-test="game-timer-cancel"]').exists()).toBe(
      false,
    );
  });

  it("rings once when it reaches zero, then goes away", async () => {
    const { wrapper } = mountWithGame(TimerDisplay, {
      state: withTimer(5_000),
      me: "p1",
    });
    vi.advanceTimersByTime(5_000);
    await nextTick();
    await nextTick();
    const up = wrapper.find('[data-test="game-timer-up"]');
    expect(up.text()).toBe("Time's up!");
    expect(sound.play).toHaveBeenCalledTimes(1);
    expect(up.attributes("data-chimed")).toBe("true");
    expect(wrapper.find('[role="status"]').text()).toBe("Time's up");
    vi.advanceTimersByTime(3_000);
    await nextTick();
    expect(sound.play).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(10_000);
    await nextTick();
    expect(wrapper.find('[data-test="game-timer"]').exists()).toBe(false);
  });

  it("stays silent when the app is muted", async () => {
    const { wrapper } = mountWithGame(TimerDisplay, {
      state: withTimer(2_000),
      me: "p1",
      ui: { isMuted: true },
    });
    vi.advanceTimersByTime(2_500);
    await nextTick();
    await nextTick();
    const up = wrapper.find('[data-test="game-timer-up"]');
    expect(up.exists()).toBe(true);
    expect(up.attributes("data-chimed")).toBe("false");
    expect(sound.play).not.toHaveBeenCalled();
  });

  it("doesn't ring for a timer that ended before it was seen", async () => {
    // joined 2 seconds after the end: "Time's up" shows, silently
    vi.setSystemTime(NOW + 7_000);
    const { wrapper } = mountWithGame(TimerDisplay, {
      state: withTimer(5_000),
      me: "p1",
    });
    await nextTick();
    expect(wrapper.find('[data-test="game-timer-up"]').exists()).toBe(true);
    expect(sound.play).not.toHaveBeenCalled();
  });

  it("lets a storyteller cancel it", async () => {
    const { wrapper, client } = mountWithGame(TimerDisplay, {
      state: withTimer(),
    });
    await wrapper.find('[data-test="game-timer-cancel"]').trigger("click");
    await nextTick();
    expect(client.view.value.public.timer).toBeNull();
    expect(wrapper.find('[data-test="game-timer"]').exists()).toBe(false);
  });
});

describe("TimerModal", () => {
  it("starts a preset on the server's clock and closes", async () => {
    const { wrapper, client, ui } = mountWithGame(TimerModal, {
      state: seatedGame(),
    });
    ui.openTimer();
    await nextTick();
    await wrapper.find('[data-test="timer-preset-180"]').trigger("click");
    await vi.waitFor(() => expect(ui.modals.timer).toBe(false));
    expect(client.view.value.public.timer).toEqual({
      startedAt: NOW + OFFSET,
      durationMs: 180_000,
      endsAt: NOW + OFFSET + 180_000,
    });
  });

  it("starts a typed minutes:seconds timer, and refuses an empty one", async () => {
    const { wrapper, client, ui } = mountWithGame(TimerModal, {
      state: seatedGame(),
    });
    ui.openTimer();
    await nextTick();
    await wrapper.find('[data-test="timer-minutes"]').setValue("0");
    await wrapper.find('[data-test="timer-seconds"]').setValue("0");
    expect(
      wrapper.find('[data-test="timer-start"]').attributes("disabled"),
    ).toBeDefined();
    await wrapper.find('[data-test="timer-minutes"]').setValue("1");
    await wrapper.find('[data-test="timer-seconds"]').setValue("15");
    await wrapper.find("form").trigger("submit");
    await vi.waitFor(() => expect(ui.modals.timer).toBe(false));
    expect(client.view.value.public.timer.durationMs).toBe(75_000);
  });

  it("cancels the running timer", async () => {
    const { wrapper, client, ui } = mountWithGame(TimerModal, {
      state: withTimer(),
    });
    ui.openTimer();
    await nextTick();
    expect(wrapper.find('[data-test="timer-running"]').text()).toContain(
      "1:30",
    );
    await wrapper.find('[data-test="timer-cancel"]').trigger("click");
    await vi.waitFor(() => expect(client.view.value.public.timer).toBeNull());
  });

  it("shows players nothing", async () => {
    const { wrapper, ui } = mountWithGame(TimerModal, {
      state: seatedGame(),
      me: "p1",
    });
    ui.openTimer();
    await nextTick();
    expect(wrapper.find('[data-test="timer-preset-60"]').exists()).toBe(false);
  });
});
