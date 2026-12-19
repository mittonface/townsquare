<template>
  <!-- Push to talk (#303): saved in this browser, like the microphone's
       processing. A row for a <ul class="rows">: App Settings' Chat tab and
       the microphone and camera setup (#308). -->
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
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useVoice } from "../../game/voice";
import ToggleRow from "./ToggleRow.vue";
import { useKeymapStore } from "../../stores/keymap.ts";
import { keyLabel } from "../../utils/keymap.ts";

const voice = useVoice();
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
</script>

<style scoped lang="scss">
.mic-note {
  margin-left: 4px;
  font-size: 80%;
  opacity: 0.75;
}
</style>
