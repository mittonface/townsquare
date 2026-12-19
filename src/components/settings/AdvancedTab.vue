<template>
  <!-- Advanced (#309): developer-ish switches. The help links (Reference
       Sheet, Game State JSON, Discord, Source Code, Third-Party Notices) are in the cog menu's
       App tab (#332). -->
  <ul class="rows">
    <ToggleRow
      label="Mock Assignments"
      test-id="mock-assignments"
      :on="ui.isMockAssignmentsAllowed"
      @toggle="ui.toggleMockAssignments()"
    />
  </ul>
</template>

<script setup lang="ts">
import { useUiStore } from "../../stores/ui";
import ToggleRow from "./ToggleRow.vue";

const ui = useUiStore();
</script>
