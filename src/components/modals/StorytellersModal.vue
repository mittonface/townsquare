<template>
  <!-- The co-storytellers (#332; the cog menu's New Game > Storytellers,
       was in Settings): invite, remove, step down. The list's own
       "Storytellers" headline is the window's title. -->
  <Modal
    class="storytellers-modal"
    :show="ui.modals.storytellers && isStoryteller"
    @close="ui.toggleModal('storytellers')"
  >
    <!-- names the dialog; the list's headline shows the same word -->
    <h3 class="visually-hidden">Storytellers</h3>
    <ul class="list" data-test="storytellers">
      <StorytellerList />
    </ul>
  </Modal>
</template>

<script setup lang="ts">
import { computed } from "vue";
import { isStoryteller as storyteller, useGame } from "../../game";
import { useUiStore } from "../../stores/ui";
import StorytellerList from "../StorytellerList.vue";
import Modal from "./Modal.vue";

const { view } = useGame();
const ui = useUiStore();
const isStoryteller = computed(() => storyteller(view.value));
</script>

<style scoped lang="scss">
.storytellers-modal :deep(.modal) {
  width: 360px;
  max-width: 90vw;
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}

// a column of rows (Modal makes a list a wrapping row of items)
.storytellers-modal .list {
  display: flex;
  flex-direction: column;
  flex-wrap: nowrap;
  align-items: stretch;
  align-self: stretch;
  min-width: 280px;
  margin: 34px 0 0;
  padding: 0;
  list-style: none;
  text-align: left;
}
</style>
