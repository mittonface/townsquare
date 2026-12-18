<template>
  <div
    v-if="status.kind !== 'none'"
    class="game-timer"
    :class="{ up: status.kind === 'up', ending }"
    data-test="game-timer"
    :data-status="status.kind"
  >
    <template v-if="status.kind === 'running'">
      <font-awesome-icon icon="stopwatch" />
      <span class="time" role="timer" data-test="game-timer-time">{{
        clock
      }}</span>
      <button
        v-if="isStoryteller"
        type="button"
        class="cancel"
        data-test="game-timer-cancel"
        title="Cancel the timer"
        aria-label="Cancel the timer"
        @click="cancel"
      >
        <font-awesome-icon icon="xmark" />
      </button>
    </template>
    <span
      v-else
      class="times-up"
      data-test="game-timer-up"
      :data-chimed="chimed ? 'true' : 'false'"
      >Time's up!</span
    >
    <!-- read out once, when the time is up -->
    <span class="sr-only" role="status">{{
      status.kind === "up" ? "Time's up" : ""
    }}</span>
  </div>
</template>

<script>
// The storytellers' countdown (#245), for everyone (players, spectators and
// storytellers), at the top of the status block (bottom right), where it
// never covers a seat. The time left is the engine's end
// time against the server's clock (our clock plus the session's
// clockOffset), so everyone sees the same. At zero it says "Time's up!" for
// a few seconds and, unless the app is muted, rings once.
import {
  formatCountdown,
  isStoryteller,
  playTimesUpSound,
  sendOrToast,
  timerStatus,
  useGame,
  useSession,
} from "../game";
import { useUiStore } from "../stores/ui";

/** The last seconds are shown in red. */
const ENDING_MS = 10_000;

export default {
  setup() {
    const game = useGame();
    return {
      view: game.view,
      session: useSession(),
      ui: useUiStore(),
      send: (command) => sendOrToast(game, command),
    };
  },
  data() {
    return {
      now: Date.now(),
      tick: /** @type {ReturnType<typeof setInterval> | null} */ (null),
      /** The timer (its end) this browser saw running, so it rings once. */
      watching: /** @type {number | null} */ (null),
      chimed: false,
    };
  },
  computed: {
    /** @returns {import("../../engine/index.ts").Timer | null} */
    timer() {
      return this.view.public.timer ?? null;
    },
    serverNow() {
      return this.now + (this.session.state.value.clockOffset ?? 0);
    },
    status() {
      return timerStatus(this.timer, this.serverNow);
    },
    clock() {
      return this.status.kind === "running"
        ? formatCountdown(this.status.remainingMs)
        : "";
    },
    ending() {
      return (
        this.status.kind === "running" && this.status.remainingMs <= ENDING_MS
      );
    },
    isStoryteller() {
      return isStoryteller(this.view);
    },
  },
  watch: {
    // tick only while there's a timer to show
    timer: {
      immediate: true,
      handler(timer) {
        this.now = Date.now();
        if (timer && this.tick === null) {
          this.tick = setInterval(() => (this.now = Date.now()), 250);
        }
        if (!timer) this.stop();
        this.chimed = false;
      },
    },
    status: {
      immediate: true,
      handler(status) {
        const endsAt = this.timer?.endsAt ?? null;
        if (status.kind === "running") this.watching = endsAt;
        else if (status.kind === "up") {
          // ring only for a timer we saw counting down: not for one that
          // ended before we joined or reconnected
          if (this.watching === endsAt) {
            this.watching = null;
            this.chimed = !this.ui.isMuted && playTimesUpSound();
          }
        } else {
          this.watching = null;
          if (endsAt === null || this.serverNow > endsAt) this.stop();
        }
      },
    },
  },
  beforeUnmount() {
    this.stop();
  },
  methods: {
    stop() {
      if (this.tick !== null) clearInterval(this.tick);
      this.tick = null;
    },
    cancel() {
      if (this.isStoryteller) this.send({ type: "clearTimer" });
    },
  },
};
</script>

<style scoped lang="scss">
@import "../vars.scss";

.game-timer {
  display: flex;
  transform-origin: right center;
  align-items: center;
  gap: 10px;
  padding: 4px 16px;
  border-radius: 20px;
  border: 2px solid rgba(255, 255, 255, 0.35);
  background: rgba(0, 0, 0, 0.75);
  box-shadow: 0 0 10px #000;
  font-size: 150%;
  font-weight: bold;
  text-shadow: 0 2px 1px black;

  .time {
    font-variant-numeric: tabular-nums;
    min-width: 3ch;
  }

  &.ending {
    border-color: $demon;
    color: #ff6a6a;
  }

  &.up {
    border-color: $demon;
    background: rgba(80, 0, 0, 0.85);
    font-family: PiratesBay, sans-serif;
    font-weight: normal;
    letter-spacing: 1px;
    animation: times-up 0.8s ease-in-out 4;
  }

  .cancel {
    border: 0;
    background: none;
    color: rgba(255, 255, 255, 0.7);
    font-size: 70%;
    cursor: pointer;
    padding: 0 0 0 4px;
    &:hover,
    &:focus-visible {
      color: $demon;
    }
  }
}

.sr-only {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

@keyframes times-up {
  0%,
  100% {
    transform: scale(1);
  }
  50% {
    transform: scale(1.15);
  }
}

@media (prefers-reduced-motion: reduce) {
  .game-timer.up {
    animation: none;
  }
}
</style>
