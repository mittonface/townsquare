<template>
  <!-- Game (#309): how the game shows for you. The storyteller's actions
       (End Game, Secret Vote, co-storytellers...) are in the cog menu
       (#332); the session id and delay are in the wifi icon's panel. -->
  <ul class="rows">
    <ToggleRow
      label="Show App Tutorial Steps"
      test-id="show-tutorial"
      :on="!ui.isTutorialHidden"
      @toggle="ui.toggleTutorialHidden()"
    />
    <ToggleRow
      v-if="!isStoryteller"
      label="Show Night Order Tabs"
      test-id="show-night-orders"
      :on="layout.state.showNightOrders"
      @toggle="layout.toggleNightOrders()"
    />
    <ToggleRow
      v-if="isStoryteller && seated"
      label="Night Order on the Seats"
      :on="ui.isNightOrder"
      @toggle="ui.toggleNightOrder()"
    />
    <ActionRow
      v-if="seated"
      :label="ui.isPublic ? 'Show Grimoire' : 'Hide Grimoire'"
      icon="book-open"
      test-id="toggle-grimoire"
      @run="ui.toggleGrimoire()"
    />
  </ul>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { isStoryteller as storyteller, useGame } from "../../game";
import { useLayoutStore } from "../../stores/layout";
import { useUiStore } from "../../stores/ui";
import ActionRow from "./ActionRow.vue";
import ToggleRow from "./ToggleRow.vue";

const { view } = useGame();
const ui = useUiStore();
const layout = useLayoutStore();

const isStoryteller = computed(() => storyteller(view.value));
const seated = computed(() => view.value.public.seats.length > 0);
</script>
