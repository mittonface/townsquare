<template>
  <Modal
    class="timer-modal"
    :show="ui.modals.timer && isStoryteller"
    @close="ui.closeTimer()"
  >
    <h3>Set Timer</h3>
    <p class="running" v-if="running" data-test="timer-running">
      A timer is running: {{ running }} left. Setting another replaces it.
    </p>
    <div class="presets" role="group" aria-label="Presets">
      <button
        v-for="seconds in presets"
        :key="seconds"
        type="button"
        class="button"
        :data-test="`timer-preset-${seconds}`"
        @click="start(seconds * 1000)"
      >
        {{ presetLabel(seconds) }}
      </button>
    </div>
    <form class="custom" @submit.prevent="startCustom">
      <label>
        <span>Minutes</span>
        <input
          v-model="minutes"
          type="number"
          min="0"
          max="60"
          step="1"
          inputmode="numeric"
          data-test="timer-minutes"
          @keyup.stop=""
        />
      </label>
      <span class="colon" aria-hidden="true">:</span>
      <label>
        <span>Seconds</span>
        <input
          v-model="seconds"
          type="number"
          min="0"
          max="59"
          step="1"
          inputmode="numeric"
          data-test="timer-seconds"
          @keyup.stop=""
        />
      </label>
      <button
        type="submit"
        class="button townsfolk"
        data-test="timer-start"
        :disabled="custom === null"
        :class="{ disabled: custom === null }"
      >
        <font-awesome-icon icon="stopwatch" /> Start
      </button>
    </form>
    <p class="error" v-if="custom === null" role="alert">
      Choose from 0:01 to 60:00.
    </p>
    <div class="button-group" v-if="view.public.timer">
      <button
        type="button"
        class="button demon"
        data-test="timer-cancel"
        @click="cancel"
      >
        <font-awesome-icon icon="circle-xmark" /> Cancel timer
      </button>
    </div>
  </Modal>
</template>

<script>
// The storyteller's Set Timer dialog (#245), opened from the menu (Z) with
// the ui store's openTimer(). Everyone sees the countdown (TimerDisplay.vue).
import Modal from "./Modal.vue";
import {
  durationFromInput,
  formatCountdown,
  isStoryteller,
  presetLabel,
  sendOrToast,
  timerStatus,
  TIMER_PRESETS,
  useGame,
  useSession,
} from "../../game";
import { useUiStore } from "../../stores/ui";

export default {
  components: { Modal },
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
      minutes: 2,
      seconds: 0,
      now: Date.now(),
      tick: /** @type {ReturnType<typeof setInterval> | undefined} */ (
        undefined
      ),
    };
  },
  computed: {
    isStoryteller() {
      return isStoryteller(this.view);
    },
    presets() {
      return TIMER_PRESETS;
    },
    custom() {
      return durationFromInput(this.minutes, this.seconds);
    },
    serverNow() {
      return this.now + (this.session.state.value.clockOffset ?? 0);
    },
    running() {
      const status = timerStatus(this.view.public.timer, this.serverNow);
      return status.kind === "running"
        ? formatCountdown(status.remainingMs)
        : null;
    },
  },
  watch: {
    "ui.modals.timer": {
      immediate: true,
      handler(open) {
        clearInterval(this.tick);
        this.tick = undefined;
        if (open) {
          this.now = Date.now();
          this.tick = setInterval(() => (this.now = Date.now()), 500);
        }
      },
    },
  },
  beforeUnmount() {
    clearInterval(this.tick);
  },
  methods: {
    presetLabel,
    async start(durationMs) {
      if (!this.isStoryteller) return;
      // the server replaces `at` with its own clock; ours is a fallback
      const at = Math.round(Date.now() + this.session.state.value.clockOffset);
      if (await this.send({ type: "setTimer", durationMs, at })) {
        this.ui.closeTimer();
      }
    },
    startCustom() {
      if (this.custom !== null) this.start(this.custom);
    },
    async cancel() {
      if (!this.isStoryteller) return;
      if (await this.send({ type: "clearTimer" })) this.ui.closeTimer();
    },
  },
};
</script>

<style scoped lang="scss">
@import "../../vars.scss";

.timer-modal :deep(.modal) {
  max-width: 520px;
  text-align: center;
}

h3 {
  margin-bottom: 10px;
}

.running {
  margin: 0 0 10px;
  font-style: italic;
}

.presets {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
  margin-bottom: 15px;

  .button {
    margin: 0;
    min-width: 80px;
  }
}

.custom {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  gap: 8px;

  label {
    display: flex;
    flex-direction: column;
    font-size: 80%;
  }

  input {
    width: 4.5em;
    font-size: 125%;
    text-align: center;
    padding: 4px;
    border-radius: 6px;
    border: 1px solid #888;
    background: rgba(0, 0, 0, 0.5);
    color: white;
    user-select: text;
  }

  .colon {
    font-size: 150%;
    padding-bottom: 4px;
  }

  .button {
    margin: 0 0 0 8px;
  }
}

.error {
  color: $demon;
  margin: 8px 0 0;
}

.button-group {
  margin-top: 15px;
}
</style>
