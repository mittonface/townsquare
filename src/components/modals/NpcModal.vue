<template>
  <Modal :show="isDisplayed" @close="ui.toggleModal('npc')">
    <h3>Choose a {{ type }} character to add to the game:</h3>
    <ul class="tokens">
      <li v-for="role in displayedRoles" :key="role.id" @click="addNpc(role)">
        <Token :role="role" />
      </li>
    </ul>
    <div class="button-group">
      <span
        class="button"
        :class="{ townsfolk: type === 'fabled' }"
        @click="type = 'fabled'"
      >
        Fabled
      </span>
      <span
        class="button"
        :class="{ townsfolk: type === 'loric' }"
        @click="type = 'loric'"
      >
        Loric
      </span>
    </div>
  </Modal>
</template>

<script lang="ts">
import { defineComponent } from "vue";
import type { Command, RoleDefinition } from "../../../engine/index.ts";
import { availableNpcs, sendOrToast, useGame } from "../../game";
import { useUiStore } from "../../stores/ui";
import Modal from "./Modal.vue";
import Token from "../Token.vue";

export default defineComponent({
  components: { Token, Modal },
  setup() {
    const game = useGame();
    return {
      view: game.view,
      ui: useUiStore(),
      send: (command: Command) => sendOrToast(game, command),
    };
  },
  computed: {
    isDisplayed() {
      return !!(this.ui.modals.npc && availableNpcs(this.view).length);
    },
    displayedRoles() {
      return availableNpcs(this.view, this.type);
    },
  },
  data() {
    return {
      type: "fabled" as "fabled" | "loric",
    };
  },
  methods: {
    async addNpc(role: RoleDefinition) {
      if (await this.send({ type: "addNpc", roleId: role.id })) {
        this.ui.toggleModal("npc");
      }
    },
  },
});
</script>

<style scoped lang="scss">
@import "../../vars.scss";

ul.tokens li {
  border-radius: 50%;
  width: 8vw;
  margin: 0.5%;
  transition: transform 500ms ease;

  @media (orientation: portrait) {
    width: 8vh;
  }

  &:hover {
    transform: scale(1.2);
    z-index: 10;
  }
}
</style>
