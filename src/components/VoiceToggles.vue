<template>
  <span v-if="available" class="voice-toggles" data-test="voice-toggles">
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
      <font-awesome-icon
        :icon="state.deafened ? 'volume-xmark' : 'volume-high'"
      />
    </button>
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
      :class="{ off: !state.cameraWanted, waiting: cameraWaiting }"
      data-test="voice-camera"
      :aria-pressed="state.cameraWanted"
      :aria-label="cameraLabel"
      :title="cameraLabel"
      :disabled="!state.canPublish"
      @click="voice.setCamera(!state.cameraWanted)"
    >
      <font-awesome-icon :icon="state.cameraWanted ? 'video' : 'video-slash'" />
    </button>
  </span>
</template>

<script>
// Quick toggles at the top right (#126, in #148's order: speaker, mic,
// camera): silence everyone else for you only ("deafen", which also mutes
// your microphone; you can unmute it again while deafened), mute your
// microphone, and your camera
// (#129: off until you turn it on; while the game hides cameras, at night
// or switched off by a storyteller, it waits and comes back by itself).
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
    /** They want the camera on, but the game hides it now. */
    cameraWaiting() {
      return this.state.cameraWanted && !this.state.canPublishVideo;
    },
    cameraLabel() {
      if (!this.state.canPublish) return "Spectators can't show a camera";
      if (this.state.cameraError === "camera_denied") {
        return "The camera was refused: allow it in your browser, then try again";
      }
      if (this.cameraWaiting) {
        return "Camera on, hidden for now (night, or turned off by the storyteller)";
      }
      return this.state.cameraWanted ? "Turn camera off" : "Turn camera on";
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
  &.waiting {
    opacity: 0.6;
  }
}
</style>
