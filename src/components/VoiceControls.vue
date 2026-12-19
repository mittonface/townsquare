<template>
  <div
    v-if="available"
    class="voice-controls"
    :class="[status, { muted: state.muted }]"
    data-test="voice-controls"
  >
    <!-- voice stopped (role change, removed, joined elsewhere...): rejoin -->
    <button
      v-if="status === 'off' && stopped"
      type="button"
      class="voice-button"
      data-test="voice-rejoin"
      :title="setupNeeded ? 'Set up your microphone' : 'Rejoin voice chat'"
      @click="join"
    >
      <font-awesome-icon :icon="isSpeaker ? 'microphone' : 'headphones'" />
    </button>
    <span
      v-else-if="status !== 'off' && !state.canPublish"
      class="voice-button listening"
      title="Listening (spectators can't speak)"
    >
      <font-awesome-icon icon="headphones" />
    </span>
    <span
      class="voice-status"
      data-test="voice-status"
      :data-status="status"
      role="status"
    >
      {{ statusText }}
    </span>
    <!-- push to talk (#303): outside the live region, so a screen reader
         isn't told of every press -->
    <span
      v-if="pttHint"
      class="voice-ptt"
      :class="{ talking: state.talking }"
      data-test="voice-ptt"
      :data-talking="state.talking ? 'true' : 'false'"
      >{{ pttHint }}</span
    >
    <span v-if="status !== 'off'" class="voice-place" data-test="voice-place">{{
      placeText
    }}</span>
  </div>
</template>

<script>
// Voice chat status (#38, #125): joining the game joins voice (see
// src/game/voice/index.ts), so there is no join button. This shows whether
// voice is on and where you are (so whom you hear), says why voice stopped,
// and offers to rejoin then. Mute and deafen are beside the settings cog
// (VoiceToggles.vue); who is speaking shows on the seats (Player.vue).
import { myLocation, placeName, useGame } from "../game";
import { useVoice } from "../game/voice";
import { dialog } from "../utils/dialog";
import { useKeymapStore } from "../stores/keymap.ts";
import { useUiStore } from "../stores/ui";
import { keyLabel } from "../utils/keymap.ts";

const ERRORS = {
  mic_denied:
    "No microphone: allow it in your browser to speak. You can still listen.",
  voice_disabled: "Voice chat isn't available on this server.",
  joined_elsewhere: "You joined voice chat in another tab or device.",
  role_changed:
    "Your role changed, so you left voice chat. Press the voice button to rejoin.",
  removed:
    "You left voice chat: you were signed out or away from the game too long. Press the voice button to rejoin.",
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
      waiting: voice.waiting,
      setupNeeded: voice.setupNeeded,
      voiceState: voice.state,
      voice,
      keymap: useKeymapStore(),
      ui: useUiStore(),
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
    /** Voice is off and won't start by itself: the person may rejoin. */
    stopped() {
      return (
        !this.waiting &&
        !!this.view.voice &&
        this.state.error !== "voice_disabled"
      );
    },
    /** Where you are, so who you hear: the town square, a chat or a room. */
    placeText() {
      return placeName(this.view, myLocation(this.view));
    },
    statusText() {
      switch (this.status) {
        case "off":
          if (this.waiting) return "Voice starts when you click";
          // the private setup (#308) shows before voice first starts
          if (this.setupNeeded) return "Set up your microphone to join";
          return this.stopped ? "Voice off" : "";
        case "connecting":
          return "Joining…";
        case "reconnecting":
          return "Reconnecting…";
        default:
          if (!this.state.canPublish) return "Listening";
          if (this.state.pushToTalk) return "Push to talk";
          return this.state.muted ? "Muted" : "Live";
      }
    },
    /** Push to talk: how to talk, or that you are (#303). */
    pttHint() {
      if (this.status !== "on" || !this.state.canPublish) return "";
      if (!this.state.pushToTalk) return "";
      if (this.state.talking) return "Talking…";
      if (this.state.deafened) return "";
      const key = this.keymap.keyFor("mute");
      return key ? `hold ${keyLabel(key)}` : "";
    },
  },
  watch: {
    "state.error"(error) {
      if (error && ERRORS[error]) dialog.toast(ERRORS[error]);
    },
  },
  methods: {
    join() {
      if (this.setupNeeded) return this.ui.openMediaSetup("join");
      return this.voice.join();
    },
  },
};
</script>

<style scoped lang="scss">
// above the status block (layout/StatusBlock.vue), in the bottom-right corner
.voice-controls {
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

.voice-place {
  font-size: 65%;
  opacity: 0.7;
  text-shadow: 0 0 3px black;
  white-space: nowrap;
}

.voice-ptt {
  font-size: 65%;
  opacity: 0.7;
  text-shadow: 0 0 3px black;
  white-space: nowrap;

  &.talking {
    opacity: 1;
    color: #6dff8a;
  }
}

.voice-status {
  font-size: 75%;
  opacity: 0.8;
  text-shadow: 0 0 3px black;
}
</style>
