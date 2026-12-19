<template>
  <!-- How the microphone is processed (#304, #305): our input gain and the
       browser's automatic gain, noise suppression and echo cancellation.
       Rows for a <ul class="rows"> (App Settings' Chat tab, and the mic
       setup screen, #308). Saved in this browser and applied live to the
       microphone; a switch the browser didn't honour says so. -->
  <SliderRow
    label="Audio Gain"
    test-id="voice-gain"
    :value="wanted.inputGain"
    :min="INPUT_GAIN.min"
    :max="INPUT_GAIN.max"
    :step="INPUT_GAIN.step"
    down-label="Quieter microphone"
    up-label="Louder microphone"
    @set="(value) => set({ inputGain: clampGain(value) })"
  />
  <ToggleRow
    v-for="row in ROWS"
    :key="row.key"
    :on="wanted[row.key]"
    :disabled="!supported[row.key]"
    :test-id="row.testId"
    @toggle="set({ [row.key]: !wanted[row.key] })"
  >
    {{ row.label }}
    <em
      v-if="!supported[row.key]"
      class="mic-note"
      :data-test="`${row.testId}-unsupported`"
      >· not in this browser</em
    >
    <em
      v-else-if="kept(row.key) !== null"
      class="mic-note"
      :data-test="`${row.testId}-kept`"
      >· your browser kept this {{ kept(row.key) ? "on" : "off" }}</em
    >
  </ToggleRow>
</template>

<script setup lang="ts">
import { useVoice } from "../../game/voice";
import {
  INPUT_GAIN,
  clampGain,
  supportedProcessing,
  type MicProcessing,
  type ProcessingKey,
} from "../../game/voice/audioSettings";
import SliderRow from "./SliderRow.vue";
import ToggleRow from "./ToggleRow.vue";

const ROWS: { key: ProcessingKey; label: string; testId: string }[] = [
  { key: "autoGainControl", label: "Auto Gain Control", testId: "voice-agc" },
  {
    key: "noiseSuppression",
    label: "Noise Suppression",
    testId: "voice-noise",
  },
  { key: "echoCancellation", label: "Echo Cancellation", testId: "voice-echo" },
];

const voice = useVoice();
const wanted = voice.micProcessing;
const supported = supportedProcessing();

const set = (patch: Partial<MicProcessing>) =>
  void voice.setMicProcessing({ ...wanted.value, ...patch });

/**
 * What the browser applied instead, when it didn't do as asked; null when
 * it did, while a change is still going in, or when it doesn't say.
 */
const kept = (key: ProcessingKey): boolean | null => {
  const { micProcessing: applied, micProcessingBusy } = voice.state.value;
  const value = applied?.[key];
  if (micProcessingBusy || value === undefined) return null;
  return value === wanted.value[key] ? null : value;
};
</script>

<style scoped lang="scss">
.mic-note {
  margin-left: 4px;
  font-size: 80%;
  opacity: 0.75;
}
</style>
