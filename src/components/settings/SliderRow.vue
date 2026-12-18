<template>
  <!-- A size in percent (#309): a slider with smaller/larger buttons either
       side and the value read out on the right. -->
  <li class="setting-row slider-row" :data-test="testId">
    <span class="label">{{ label }}</span>
    <span class="control">
      <button
        type="button"
        class="icon"
        :data-test="`${testId}-down`"
        :aria-label="downLabel"
        :title="downLabel"
        :disabled="value <= min"
        @click="$emit('set', value - step)"
      >
        <font-awesome-icon icon="minus" />
      </button>
      <input
        type="range"
        :min="min"
        :max="max"
        :step="step"
        :value="value"
        :aria-label="label"
        :aria-valuetext="`${value}%`"
        :data-test="`${testId}-slider`"
        @input="set"
      />
      <button
        type="button"
        class="icon"
        :data-test="`${testId}-up`"
        :aria-label="upLabel"
        :title="upLabel"
        :disabled="value >= max"
        @click="$emit('set', value + step)"
      >
        <font-awesome-icon icon="plus" />
      </button>
      <span class="readout" :data-test="`${testId}-value`">{{ value }}%</span>
    </span>
  </li>
</template>

<script setup lang="ts">
defineProps<{
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  testId: string;
  downLabel: string;
  upLabel: string;
}>();
const emit = defineEmits<{ set: [value: number] }>();
const set = (event: Event) =>
  emit("set", Number((event.target as HTMLInputElement).value));
</script>
