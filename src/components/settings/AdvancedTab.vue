<template>
  <!-- Advanced (#309): developer-ish switches, then the help links. -->
  <ul class="rows">
    <ToggleRow
      label="Mock Assignments"
      test-id="mock-assignments"
      :on="ui.isMockAssignmentsAllowed"
      @toggle="ui.toggleMockAssignments()"
    />
  </ul>
  <h4>Help</h4>
  <ul class="rows">
    <ActionRow
      label="Reference Sheet"
      icon="address-card"
      @run="ui.toggleModal('reference')"
    />
    <ActionRow
      label="Game State JSON"
      icon="file-code"
      @run="ui.toggleModal('gameState')"
    />
    <ActionRow
      label="Join Unofficial Discord"
      :icon="['fab', 'discord']"
      :href="COMMUNITY_URL"
    />
    <ActionRow
      label="Source Code"
      :icon="['fab', 'github']"
      :href="SOURCE_URL"
    />
  </ul>
</template>

<script setup lang="ts">
import { useUiStore } from "../../stores/ui";
import { COMMUNITY_URL, SOURCE_URL } from "../../utils/links";
import ActionRow from "./ActionRow.vue";
import ToggleRow from "./ToggleRow.vue";

const ui = useUiStore();
</script>
