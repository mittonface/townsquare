<template>
  <Modal
    class="gather"
    :show="ui.modals.gather && isStoryteller"
    @close="ui.toggleModal('gather')"
  >
    <!-- Gather Your Players (#241), from New Game [1]: the seats -->
    <div class="gather-panel" data-test="gather">
      <h3>Gather Your Players</h3>
      <p
        v-if="!ui.isTutorialHidden"
        class="tutorial"
        data-test="gather-tutorial"
      >
        Add, shuffle or remove player seats here. When there are enough seats
        for everyone,
        <button
          type="button"
          class="next-step"
          data-test="gather-next"
          @click="ui.toggleModal('edition')"
        >
          <kbd>2</kbd> Select an Edition
        </button>
      </p>
      <label class="tutorial-toggle">
        <input
          type="checkbox"
          data-test="gather-tutorial-toggle"
          v-model="showTutorial"
        />
        Show App Tutorial Steps
      </label>
      <p class="count" data-test="gather-count">
        {{ seats.length }} {{ seats.length === 1 ? "seat" : "seats" }},
        {{ claimed }} claimed
      </p>
      <div class="actions">
        <button
          type="button"
          class="button townsfolk"
          data-test="gather-add"
          :class="{ disabled: !canAdd }"
          :disabled="!canAdd"
          @click="addSeat"
        >
          <font-awesome-icon icon="circle-plus" /> Add Seat
        </button>
        <button
          type="button"
          class="button"
          data-test="gather-shuffle"
          :class="{ disabled: !canShuffle }"
          :disabled="!canShuffle"
          @click="shuffleSeats"
        >
          <font-awesome-icon icon="shuffle" /> Shuffle Seats
        </button>
        <button
          type="button"
          class="button"
          data-test="gather-clear-empty"
          :class="{ disabled: !hasEmptySeat }"
          :disabled="!hasEmptySeat"
          @click="clearEmpty"
        >
          <font-awesome-icon icon="circle-minus" /> Clear Empty
        </button>
        <button
          type="button"
          class="button demon"
          data-test="gather-clear-all"
          :class="{ disabled: !seats.length }"
          :disabled="!seats.length"
          @click="clearAll"
        >
          <font-awesome-icon icon="trash-can" /> Clear All
        </button>
      </div>
    </div>
  </Modal>
</template>

<script>
import {
  isStoryteller,
  lastEmptySeat,
  sendOrToast,
  shuffled,
  useGame,
} from "../../game";
import { MAX_SEATS } from "../../../engine/index.ts";
import { useUiStore } from "../../stores/ui";
import Modal from "./Modal.vue";

export default {
  components: { Modal },
  setup() {
    const game = useGame();
    return {
      view: game.view,
      ui: useUiStore(),
      send: (command) => sendOrToast(game, command),
    };
  },
  computed: {
    /** "Show App Tutorial Steps", remembered per browser (ui store). */
    showTutorial: {
      get() {
        return !this.ui.isTutorialHidden;
      },
      set(on) {
        this.ui.toggleTutorialHidden(!on);
      },
    },
    isStoryteller() {
      return isStoryteller(this.view);
    },
    seats() {
      return this.view.public.seats;
    },
    claimed() {
      const { seatsById } = this.view.public;
      return this.seats.filter((id) => seatsById[id].occupant).length;
    },
    canAdd() {
      return this.seats.length < MAX_SEATS;
    },
    /** Seats can't move during a vote. */
    canShuffle() {
      return this.seats.length > 1 && !this.view.public.nomination;
    },
    /** A seat Clear Empty would remove (as the engine's removeEmptySeat). */
    hasEmptySeat() {
      return !this.view.public.nomination && lastEmptySeat(this.view) !== null;
    },
  },
  methods: {
    addSeat() {
      if (!this.canAdd) return;
      return this.send({ type: "addSeat" });
    },
    shuffleSeats() {
      if (!this.canShuffle) return;
      return this.send({ type: "randomizeSeats", order: shuffled(this.seats) });
    },
    /**
     * Remove every seat nobody has claimed (and that holds nothing in the
     * grimoire), one at a time as the engine's removeEmptySeat does.
     */
    async clearEmpty() {
      for (let i = 0; i < MAX_SEATS && this.hasEmptySeat; i++) {
        if (!(await this.send({ type: "removeEmptySeat" }))) return;
      }
    },
    async clearAll() {
      if (!this.seats.length) return;
      const ok = await this.$dialog.confirm(
        "Remove all seats? Players lose their seats, and any vote in progress ends.",
      );
      // also aborts a vote in progress and resets the bluffs
      if (ok) await this.send({ type: "clearSeats" });
    },
  },
};
</script>

<style scoped lang="scss">
.gather-panel {
  width: min(460px, 80vw);
  text-align: center;
}

h3 {
  margin: 0 50px 10px;
  text-transform: uppercase;
}

.tutorial {
  margin: 0 0 8px;
  line-height: 1.6;
}

.next-step {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-left: 4px;
  padding: 0 10px;
  border: 1px solid rgba(255, 255, 255, 0.6);
  border-radius: 12px;
  background: rgba(255, 255, 255, 0.1);
  color: inherit;
  font: inherit;
  cursor: pointer;
  &:hover,
  &:focus-visible {
    color: red;
  }
  kbd {
    font-family: inherit;
    font-size: 80%;
    padding: 0 5px;
    border: 1px solid currentColor;
    border-radius: 4px;
  }
}

.tutorial-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 85%;
  cursor: pointer;
}

.count {
  margin: 8px 0 0;
  font-size: 85%;
  opacity: 0.8;
}

.actions {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 4px 10px;
  margin-top: 8px;
  .button {
    width: 100%;
    font-size: 110%;
    line-height: 2;
    margin: 4px 0;
  }
}
</style>
