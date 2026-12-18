<template>
  <!-- An on/off setting (#309): the whole row is one button, and its switch
       shows a gold tick when on, a dark knob when off. -->
  <li class="setting-row">
    <button
      type="button"
      class="item"
      :data-test="testId || undefined"
      :aria-pressed="on ? 'true' : 'false'"
      :disabled="disabled"
      @click="$emit('toggle')"
    >
      <span class="label"
        ><slot>{{ label }}</slot></span
      >
      <span class="switch" :class="{ on }" aria-hidden="true">
        <font-awesome-icon v-if="on" icon="check" />
        <span v-else class="knob"></span>
      </span>
    </button>
  </li>
</template>

<script setup lang="ts">
defineProps<{
  label?: string;
  on: boolean;
  testId?: string;
  disabled?: boolean;
}>();
defineEmits<{ toggle: [] }>();
</script>
