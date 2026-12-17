<template>
  <div
    v-if="available"
    class="voice-controls"
    :class="[status, { muted: state.muted }]"
    data-test="voice-controls"
  >
    <!-- not in voice: one button to join (asks for the microphone) -->
    <button
      v-if="status === 'off'"
      type="button"
      class="voice-button"
      data-test="voice-join"
      :title="
        state.canPublish || isSpeaker
          ? 'Join voice chat (asks for your microphone)'
          : 'Listen to voice chat'
      "
      @click="join"
    >
      <font-awesome-icon :icon="isSpeaker ? 'microphone' : 'headphones'" />
    </button>

    <template v-else>
      <button
        v-if="state.canPublish"
        type="button"
        class="voice-button"
        data-test="voice-mute"
        :aria-pressed="state.muted"
        :title="state.muted ? 'Unmute' : 'Mute'"
        :disabled="status !== 'on'"
        @click="setMuted(!state.muted)"
      >
        <font-awesome-icon
          :icon="state.muted ? 'microphone-slash' : 'microphone'"
        />
      </button>
      <span
        v-else
        class="voice-button listening"
        title="Listening (spectators can't speak)"
      >
        <font-awesome-icon icon="headphones" />
      </span>
      <button
        type="button"
        class="voice-button leave"
        data-test="voice-leave"
        title="Leave voice chat"
        @click="leave"
      >
        <font-awesome-icon icon="phone-slash" />
      </button>
      <span
        class="voice-status"
        data-test="voice-status"
        :data-status="status"
        role="status"
      >
        {{ statusText }}
      </span>
      <span class="voice-place" data-test="voice-place">{{ placeText }}</span>
    </template>
  </div>
</template>

<script>
// Voice chat controls (#38): a small button in the corner of a live game.
// Join (asks for the microphone once), mute or unmute, leave. Who is
// speaking shows on the seats (Player.vue).
import { myLocation, placeName, useGame } from "../game";
import { useVoice } from "../game/voice";
import { dialog } from "../utils/dialog";

const ERRORS = {
  mic_denied:
    "No microphone: allow it in your browser to speak. You can still listen.",
  voice_disabled: "Voice chat isn't available on this server.",
  joined_elsewhere: "You joined voice chat in another tab or device.",
  role_changed:
    "Your role changed, so you left voice chat. Press the voice button to join again.",
  removed:
    "You left voice chat: you were signed out or away from the game too long. Press the voice button to join again.",
  unavailable: "Voice chat is unavailable right now.",
  disconnected: "Lost the voice chat connection.",
  not_connected: "Not connected to the live game.",
};

export default {
  setup() {
    const game = useGame();
    const voice = useVoice();
    return {
      view: game.view,
      available: voice.available,
      voiceState: voice.state,
      voice,
    };
  },
  computed: {
    state() {
      return this.voiceState;
    },
    status() {
      return this.state.status;
    },
    isSpeaker() {
      return !!this.view.voice?.canPublish;
    },
    /** Where you are, so who you hear: the town square or a private chat. */
    placeText() {
      return placeName(this.view, myLocation(this.view));
    },
    statusText() {
      switch (this.status) {
        case "connecting":
          return "Joining…";
        case "reconnecting":
          return "Reconnecting…";
        default:
          return this.state.canPublish
            ? this.state.muted
              ? "Muted"
              : "Live"
            : "Listening";
      }
    },
  },
  watch: {
    "state.error"(error) {
      if (error && ERRORS[error]) dialog.toast(ERRORS[error]);
    },
  },
  methods: {
    join() {
      return this.voice.join();
    },
    leave() {
      this.voice.leave();
    },
    setMuted(muted) {
      return this.voice.setMuted(muted);
    },
  },
};
</script>

<style scoped lang="scss">
.voice-controls {
  position: absolute;
  right: 10px;
  bottom: 28px;
  z-index: 60;
  display: flex;
  align-items: center;
  gap: 6px;
  flex-direction: row-reverse;
}

.voice-button {
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: 3px solid black;
  background: rgba(0, 0, 0, 0.5);
  color: white;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  font-size: 16px;
  filter: drop-shadow(0 4px 6px rgba(0, 0, 0, 0.5));
  transition:
    color 200ms,
    background 200ms;
  padding: 0;

  &:hover:not(:disabled) {
    color: red;
  }
  &:disabled {
    cursor: default;
    opacity: 0.6;
  }
  &.listening {
    cursor: default;
  }
}

.on:not(.muted) .voice-button[data-test="voice-mute"] {
  background: rgba(31, 101, 255, 0.7);
}

.voice-place {
  font-size: 65%;
  opacity: 0.7;
  text-shadow: 0 0 3px black;
  white-space: nowrap;
}

.voice-status {
  font-size: 75%;
  opacity: 0.8;
  text-shadow: 0 0 3px black;
}
</style>
