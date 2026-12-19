<template>
  <!-- Chat (#309): voice and camera. The same switches as the quick toggles
       at the top right (VoiceToggles.vue), on the same voice state. The
       microphone's processing (#304, #305) and push to talk (#303) are
       saved in this browser, so they can be set outside a game too. -->
  <ul class="rows">
    <ToggleRow
      v-if="voice.available.value"
      label="Microphone"
      test-id="settings-microphone"
      :on="!state.muted"
      :disabled="!canUseMic || pushToTalk"
      @toggle="voice.setMuted(!state.muted)"
    />
    <MicProcessingControls />
    <!-- #303: saved in this browser, like the processing above -->
    <ToggleRow
      test-id="push-to-talk"
      :on="pushToTalk"
      @toggle="voice.setPushToTalk(!pushToTalk)"
    >
      Push To Talk
      <em v-if="pushToTalk" class="mic-note" data-test="push-to-talk-hint"
        >· {{ holdHint }}</em
      >
    </ToggleRow>
    <template v-if="voice.available.value">
      <ToggleRow
        label="Listen To Voice Chat"
        test-id="settings-listen"
        :on="!state.deafened"
        @toggle="voice.setDeafened(!state.deafened)"
      />
      <ToggleRow
        label="Camera"
        test-id="settings-camera"
        :on="state.cameraWanted"
        :disabled="!state.canPublish"
        @toggle="voice.setCamera(!state.cameraWanted)"
      />
    </template>
  </ul>
  <p
    v-if="!voice.available.value"
    class="empty"
    data-test="settings-chat-unavailable"
  >
    Your microphone settings apply whenever you speak. The rest show here during
    a live game with voice.
  </p>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useVoice } from "../../game/voice";
import MicProcessingControls from "./MicProcessingControls.vue";
import ToggleRow from "./ToggleRow.vue";
import { useKeymapStore } from "../../stores/keymap.ts";
import { keyLabel } from "../../utils/keymap.ts";

const voice = useVoice();
const state = voice.state;
const pushToTalk = voice.pushToTalk;
const keymap = useKeymapStore();
/**
 * How to talk in push to talk. The microphone stays open (muted) meanwhile,
 * so the browser's "microphone in use" sign stays on.
 */
const holdHint = computed(() => {
  const key = keymap.keyFor("mute");
  return key
    ? `hold ${keyLabel(key)} or the mic button to talk`
    : "hold the mic button to talk";
});
/** As VoiceToggles: a mic needs voice on and a seat (not a spectator). */
const canUseMic = computed(
  () =>
    state.value.canPublish &&
    (state.value.status === "on" || state.value.status === "reconnecting"),
);
</script>

<style scoped lang="scss">
.mic-note {
  margin-left: 4px;
  font-size: 80%;
  opacity: 0.75;
}
</style>
