<template>
  <!-- Chat (#309): voice and camera. The same switches as the quick toggles
       at the top right (VoiceToggles.vue), on the same voice state. -->
  <ul v-if="voice.available.value" class="rows">
    <ToggleRow
      label="Microphone"
      test-id="settings-microphone"
      :on="!state.muted"
      :disabled="!canUseMic"
      @toggle="voice.setMuted(!state.muted)"
    />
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
  </ul>
  <p v-else class="empty" data-test="settings-chat-unavailable">
    Voice and camera settings show here during a live game with voice.
  </p>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useVoice } from "../../game/voice";
import ToggleRow from "./ToggleRow.vue";

const voice = useVoice();
const state = voice.state;
/** As VoiceToggles: a mic needs voice on and a seat (not a spectator). */
const canUseMic = computed(
  () =>
    state.value.canPublish &&
    (state.value.status === "on" || state.value.status === "reconnecting"),
);
</script>
