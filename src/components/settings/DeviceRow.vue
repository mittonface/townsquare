<template>
  <!-- A device to choose (#308): the label, a dropdown of the devices the
       browser lists (and "System default"), and an optional control on the
       right (the slot: App Settings' mic and camera switches). A saved
       device that isn't plugged in stays listed, marked so. -->
  <li class="setting-row device-row">
    <label class="label" :for="selectId">{{ label }}</label>
    <span class="control">
      <span class="select-wrap">
        <select
          :id="selectId"
          class="device-select"
          :data-test="testId || undefined"
          :value="value ?? ''"
          :disabled="disabled"
          @change="choose"
        >
          <option value="">System default</option>
          <option v-for="device in devices" :key="device.id" :value="device.id">
            {{ device.label }}
          </option>
          <option v-if="missing" :value="missing.id" disabled>
            {{ missing.label || label }} (not connected)
          </option>
        </select>
        <font-awesome-icon class="chevron" icon="chevron-down" />
      </span>
      <slot />
    </span>
  </li>
</template>

<script setup lang="ts">
import { computed, useId } from "vue";
import type { DeviceInfo, SavedDevice } from "../../game/voice/devices";

const props = defineProps<{
  label: string;
  /** The devices listed now. */
  devices: readonly DeviceInfo[];
  /** The chosen device's id; undefined or null: the system default. */
  value?: string | null;
  /** The saved device, shown even while it isn't plugged in. */
  saved?: SavedDevice | null;
  testId?: string;
  disabled?: boolean;
}>();
const emit = defineEmits<{
  /** A device chosen (null: the system default). */
  choose: [device: DeviceInfo | null];
}>();

const selectId = `device-${useId()}`;

/** The chosen device, when the browser doesn't list it now. */
const missing = computed(() => {
  const id = props.value;
  if (!id || props.devices.some((d) => d.id === id)) return null;
  return {
    id,
    label: props.saved?.id === id ? props.saved.label : "",
  };
});

const choose = (event: Event) => {
  const id = (event.target as HTMLSelectElement).value;
  emit("choose", props.devices.find((d) => d.id === id) ?? null);
};
</script>

<style scoped lang="scss">
.device-row .control {
  position: relative;
  flex: 0 1 auto;
  min-width: 0;
}

.device-select {
  appearance: none;
  min-width: 0;
  max-width: min(320px, 50vw);
  padding: 2px 26px 2px 6px;
  border: 0;
  border-radius: 4px;
  background: none;
  color: #e0a93a;
  font: inherit;
  text-overflow: ellipsis;
  cursor: pointer;
  &:hover:not(:disabled),
  &:focus-visible {
    color: #ffc964;
  }
  &:focus-visible {
    outline: 2px solid white;
    outline-offset: -2px;
  }
  &:disabled {
    opacity: 0.5;
    cursor: default;
  }
  option {
    color: white;
    background: #222;
  }
}

.select-wrap {
  position: relative;
  display: inline-flex;
  align-items: center;
  min-width: 0;
}

.chevron {
  position: absolute;
  right: 8px;
  pointer-events: none;
  color: #e0a93a;
  font-size: 70%;
}
</style>
