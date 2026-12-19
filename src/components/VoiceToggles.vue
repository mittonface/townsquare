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
    <!-- push to talk (#303): held to talk, not a toggle -->
    <button
      v-if="pushToTalk"
      type="button"
      class="toggle ptt"
      :class="{ transmitting: state.talking }"
      data-test="voice-mute"
      data-ptt="true"
      :data-transmitting="state.talking ? 'true' : 'false'"
      :aria-pressed="state.talking"
      :aria-label="micLabel"
      :title="micLabel"
      :disabled="!canUseMic"
      @pointerdown="hold.onPointerdown"
      @pointerup="hold.onPointerEnd"
      @pointercancel="hold.onPointerEnd"
      @lostpointercapture="hold.onPointerEnd"
      @keydown="hold.onKeydown"
      @keyup="hold.onKeyup"
      @blur="hold.onBlur"
      @contextmenu.prevent
    >
      <font-awesome-icon icon="microphone" />
    </button>
    <button
      v-else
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
// microphone (or, in push to talk, hold it to talk: #303), and your camera
// (#129: off until you turn it on; while the game hides cameras, at night
// or switched off by a storyteller, it waits and comes back by itself).
import { useVoice } from "../game/voice";
import { useHoldToTalk, pushToTalkLabel } from "./holdToTalk.ts";
import { useKeymapStore } from "../stores/keymap.ts";

export default {
  setup() {
    const voice = useVoice();
    return {
      voice,
      available: voice.available,
      state: voice.state,
      pushToTalk: voice.pushToTalk,
      hold: useHoldToTalk(),
      keymap: useKeymapStore(),
    };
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
      if (this.pushToTalk) {
        return this.state.talking
          ? "Talking"
          : pushToTalkLabel(this.keymap.keyFor("mute"));
      }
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
  // push to talk (#303): dim while idle, lit while sending
  &.ptt {
    touch-action: none;
    user-select: none;
    -webkit-user-select: none;
    -webkit-touch-callout: none;
    opacity: 0.55;
    transition:
      color 80ms,
      opacity 80ms,
      filter 80ms;
  }
  &.ptt.transmitting {
    opacity: 1;
    color: #6dff8a;
    filter: drop-shadow(0 0 4px #6dff8a) drop-shadow(0 0 8px #2ecc40);
  }
}
</style>
