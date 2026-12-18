<template>
  <div class="bluffs" data-test="bluffs-panel">
    <p class="hint">
      {{
        isStoryteller
          ? "The three good characters the Demon may bluff as. Choose one by clicking its token."
          : "Your notes: characters you think are not in play."
      }}
    </p>
    <ul>
      <li
        v-for="(role, index) in bluffs"
        :key="index"
        data-test="bluff"
        @click="openBluffModal(index)"
      >
        <Token :role="role"></Token>
        <span class="name">{{ role.name || "Not chosen" }}</span>
      </li>
    </ul>
  </div>
</template>

<script lang="ts">
// The BLUFFS tab (#148): the storyteller's three demon bluffs, or a
// player's own "other characters" notes (from their notebook). Clicking a
// token chooses it in the role modal (TownSquare.vue renders it).
import { defineComponent } from "vue";
import type { RoleDefinition } from "../../../engine/index.ts";
import Token from "../Token.vue";
import {
  grimoireBluffs,
  isStoryteller,
  notebookBluffs,
  useGame,
} from "../../game";
import { useUiStore } from "../../stores/ui";

export default defineComponent({
  components: { Token },
  setup() {
    return { view: useGame().view, ui: useUiStore() };
  },
  computed: {
    isStoryteller() {
      return isStoryteller(this.view);
    },
    /** Demon bluffs for the storyteller; a player's own "other characters". */
    bluffs() {
      const bluffs = grimoireBluffs(this.view) ?? notebookBluffs(this.view);
      return bluffs.map((role): Partial<RoleDefinition> => role || {});
    },
  },
  methods: {
    openBluffModal(index: number) {
      this.ui.selectedBluff = index;
      this.ui.toggleModal("role");
    },
  },
});
</script>

<style scoped lang="scss">
.bluffs {
  padding: 8px 10px 10px;
  overflow-y: auto;
}

.hint {
  margin: 0 0 8px;
  font-size: 90%;
  opacity: 0.7;
}

ul {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
}

li {
  width: clamp(60px, 28%, 110px);
  display: flex;
  flex-direction: column;
  align-items: center;
  cursor: pointer;

  .token {
    width: 100%;
    aspect-ratio: 1;
    font-size: 70%;
  }
  :deep(.token .ability) {
    display: none;
  }
  &:hover .token {
    filter: drop-shadow(0 0 6px white);
  }
  .name {
    margin-top: 4px;
    font-size: 85%;
    text-align: center;
  }
}
</style>
