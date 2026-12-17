<template>
  <span v-if="available" class="voice-toggles" data-test="voice-toggles">
    <button
      type="button"
      class="toggle"
      :class="{ off: state.muted }"
      data-test="voice-mute"
      :aria-pressed="state.muted"
      :aria-label="micLabel"
      :title="micLabel"
      :disabled="!canUseMic"
      @click="voice.setMuted(!state.muted)"
    >
      <font-awesome-icon
        :icon="state.muted ? 'microphone-slash' : 'microphone'"
      />
    </button>
    <button
      type="button"
      class="toggle"
      :class="{ off: state.deafened }"
      data-test="voice-deafen"
      :aria-pressed="state.deafened"
      :aria-label="speakerLabel"
      :title="speakerLabel"
      @click="voice.setDeafened(!state.deafened)"
    >
      <font-awesome-icon :icon="state.deafened ? 'volume-mute' : 'volume-up'" />
    </button>
  </span>
</template>

<script>
// Two quick toggles beside the settings cog (#126): mute your microphone,
// and silence everyone else for you only ("deafen", which also mutes your
// microphone; you can unmute it again while deafened).
import { useVoice } from "../game/voice";

export default {
  setup() {
    const voice = useVoice();
    return { voice, available: voice.available, state: voice.state };
  },
  computed: {
    canUseMic() {
      return (
        this.state.canPublish &&
        (this.state.status === "on" || this.state.status === "reconnecting")
      );
    },
    micLabel() {
      if (!this.state.canPublish) return "Spectators can't speak";
      return this.state.muted ? "Unmute microphone" : "Mute microphone";
    },
    speakerLabel() {
      return this.state.deafened
        ? "Hear everyone again"
        : "Silence everyone else (only for you)";
    },
  },
};
</script>

<style scoped lang="scss">
.voice-toggles {
  display: inline-flex;
  gap: 8px;
  cursor: default;
}

.toggle {
  background: none;
  border: 0;
  padding: 0 2px;
  margin: 0;
  color: white;
  font-size: inherit;
  cursor: pointer;
  border-radius: 4px;

  &:hover:not(:disabled),
  &:focus-visible {
    color: red;
  }
  &:focus-visible {
    outline: 2px solid white;
  }
  &:disabled {
    cursor: default;
    opacity: 0.5;
  }
  &.off {
    color: #ff6b6b;
  }
}
</style>
