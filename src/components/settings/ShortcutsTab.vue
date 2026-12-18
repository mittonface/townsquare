<template>
  <!-- Shortcuts (#309): the keys that work for you now, read only. Changing
       them comes with the keymap. -->
  <div class="shortcuts" data-test="settings-shortcuts">
    <ul class="rows">
      <SettingRow
        v-for="row in rows"
        :key="row.id"
        :label="row.label"
        :data-test="`shortcut-${row.id}`"
      >
        <kbd class="key">{{ row.key }}</kbd>
      </SettingRow>
      <SettingRow v-for="fixed in FIXED" :key="fixed.key" :label="fixed.label">
        <kbd class="key">{{ fixed.key }}</kbd>
      </SettingRow>
    </ul>
  </div>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { useMenuRows } from "../menu/menuRows.ts";
import SettingRow from "./SettingRow.vue";

/** App.vue's own keys, which no menu row shows. */
const FIXED = [
  { label: "Leave a Chat", key: "BACKSPACE" },
  { label: "Vote Yes / No", key: "↑ / ↓" },
  { label: "Close", key: "ESC" },
];

const { tabs } = useMenuRows();
/** The menu's rows with a key that this viewer has. */
const rows = computed(() =>
  tabs.value.flatMap((tab) => tab.rows.filter((row) => row.shown && row.key)),
);
</script>
