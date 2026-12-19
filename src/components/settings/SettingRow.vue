<template>
  <!-- One App Settings row (#309): the label on the left, its control (or a
       read-only value) on the right. Styled by SettingsModal's rows.scss. -->
  <li class="setting-row">
    <span class="label"
      ><slot name="label">{{ label }}</slot></span
    >
    <span class="control"><slot /></span>
  </li>
</template>

<script setup lang="ts">
defineProps<{ label?: string }>();
</script>
