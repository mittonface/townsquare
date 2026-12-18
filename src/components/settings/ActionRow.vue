<template>
  <!-- A row that does something when clicked (#309): a button, or a link with
       `href`, with its icon in a small button on the right. -->
  <li class="setting-row">
    <component
      :is="href ? 'a' : 'button'"
      :type="href ? undefined : 'button'"
      :href="href"
      :target="href ? '_blank' : undefined"
      :rel="href ? 'noopener' : undefined"
      class="item"
      :data-test="testId || undefined"
      @click="$emit('run')"
    >
      <span class="label"
        ><slot>{{ label }}</slot></span
      >
      <span class="pill" aria-hidden="true">
        <font-awesome-icon :icon="icon" />
      </span>
    </component>
  </li>
</template>

<script setup lang="ts">
defineProps<{
  label?: string;
  /** A Font Awesome icon name, or [prefix, name]. */
  icon: string | string[];
  testId?: string;
  href?: string;
}>();
defineEmits<{ run: [] }>();
</script>
