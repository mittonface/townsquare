<template>
  <Modal
    class="game-state"
    :show="ui.modals.gameState"
    @close="ui.toggleModal('gameState')"
  >
    <h3>Current Game State</h3>
    <textarea
      :value="gamestate"
      @input.stop="input = $event.target.value"
      @click="$event.target.select()"
      @keyup.stop=""
    ></textarea>
    <div class="button-group">
      <div class="button townsfolk" @click="copy">
        <font-awesome-icon icon="copy" /> Copy JSON
      </div>
      <div class="button demon" @click="load" v-if="isStoryteller">
        <font-awesome-icon icon="gear" /> Load State
      </div>
    </div>
  </Modal>
</template>

<script>
import Modal from "./Modal";
import { gameToJson, importGameJson, isStoryteller, useGame } from "../../game";
import { useUiStore } from "../../stores/ui";

export default {
  components: {
    Modal,
  },
  setup() {
    const game = useGame();
    return { game, view: game.view, ui: useUiStore() };
  },
  computed: {
    gamestate() {
      return gameToJson(this.view);
    },
    isStoryteller() {
      return isStoryteller(this.view);
    },
  },
  data() {
    return {
      input: "",
    };
  },
  methods: {
    copy() {
      navigator.clipboard.writeText(this.input || this.gamestate);
    },
    async load() {
      if (!this.isStoryteller) return;
      const result = await importGameJson(
        this.game,
        this.input || this.gamestate,
      );
      if (!result.ok) {
        this.$dialog.alert("Unable to load the game state: " + result.error);
        return;
      }
      this.input = "";
      this.ui.toggleModal("gameState");
    },
  },
};
</script>

<style lang="scss" scoped>
@import "../../vars.scss";

h3 {
  text-align: center;
  margin: 0 40px;
}

textarea {
  background: transparent;
  color: white;
  white-space: pre-wrap;
  word-break: break-all;
  border: 1px solid rgba(255, 255, 255, 0.5);
  width: 60vw;
  height: 30vh;
  max-width: 100%;
  margin: 5px 0;
}
</style>
