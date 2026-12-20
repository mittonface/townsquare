<template>
  <!-- Choosing players or characters for a night wake (#389), for the
       storyteller's message and the woken player's answer alike: toggle
       any number, then add them. -->
  <div class="wake-picker" :data-test="`wake-picker-${mode}`">
    <div v-if="mode === 'character'" class="picker-tools">
      <label>
        <input
          v-model="all"
          type="checkbox"
          data-test="wake-picker-all-characters"
        />
        All characters
      </label>
      <input
        v-if="all"
        v-model="filter"
        type="search"
        class="filter"
        placeholder="Find a character"
        aria-label="Find a character"
        data-test="wake-picker-filter"
      />
    </div>
    <ul class="options">
      <li v-for="option in options" :key="option.id">
        <button
          type="button"
          class="option"
          :class="{ chosen: chosen.includes(option.id) }"
          :aria-pressed="chosen.includes(option.id) ? 'true' : 'false'"
          :disabled="!chosen.includes(option.id) && chosen.length >= max"
          data-test="wake-picker-option"
          :data-value="option.id"
          @click="toggle(option.id)"
        >
          <span
            v-if="option.image"
            class="role-icon"
            :style="{ backgroundImage: cssUrl(option.image) }"
          ></span>
          <font-awesome-icon v-else icon="user" />
          {{ option.name }}
        </button>
      </li>
    </ul>
    <div class="button-group">
      <button
        type="button"
        class="button"
        data-test="wake-picker-cancel"
        @click="$emit('cancel')"
      >
        Cancel
      </button>
      <button
        type="button"
        class="button townsfolk"
        :disabled="!chosen.length"
        data-test="wake-picker-done"
        @click="done"
      >
        {{ doneLabel }}
      </button>
    </div>
  </div>
</template>

<script>
import cssUrl from "../utils/cssUrl";
import { getImage } from "../utils/roleImage";
import { seatName, useGame, wakeCharacters } from "../game";
import { useUiStore } from "../stores/ui";

export default {
  props: {
    /** "seat" or "character". */
    mode: { type: String, required: true },
    /** What the done button says. */
    doneLabel: { type: String, default: "Add" },
    /** How many may be chosen. */
    max: { type: Number, default: 12 },
  },
  emits: ["pick", "cancel"],
  setup() {
    const game = useGame();
    return { view: game.view, ui: useUiStore() };
  },
  data() {
    return {
      /** @type {string[]} */
      chosen: [],
      all: false,
      filter: "",
    };
  },
  computed: {
    options() {
      if (this.mode === "seat") {
        return this.view.public.seats.map((seat, i) => ({
          id: seat,
          name: seatName(this.view, seat) || `Seat ${i + 1}`,
          image: undefined,
        }));
      }
      const needle = this.filter.trim().toLowerCase();
      return wakeCharacters(this.view, this.all)
        .filter((r) => !needle || r.name.toLowerCase().includes(needle))
        .map((r) => ({
          id: r.id,
          name: r.name,
          image: getImage(r, 0, this.ui),
        }));
    },
  },
  methods: {
    cssUrl,
    toggle(id) {
      const i = this.chosen.indexOf(id);
      if (i >= 0) this.chosen.splice(i, 1);
      else this.chosen.push(id);
    },
    done() {
      this.$emit("pick", [...this.chosen]);
      this.chosen = [];
    },
  },
};
</script>

<style scoped lang="scss">
.wake-picker {
  margin: 0.5em 0;
  padding: 0.5em;
  border-radius: 8px;
  background: rgba(255, 255, 255, 0.06);
}

.picker-tools {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5em 1em;
  align-items: center;
  margin-bottom: 0.5em;

  .filter {
    flex: 1;
    min-width: 8em;
  }
}

.options {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 0.35em;
  max-height: 14em;
  overflow-y: auto;
}

.option {
  display: inline-flex;
  align-items: center;
  gap: 0.35em;
  padding: 0.25em 0.6em;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.4);
  background: rgba(0, 0, 0, 0.4);
  color: white;
  font: inherit;
  cursor: pointer;

  &.chosen {
    border-color: #6cf;
    background: rgba(31, 101, 255, 0.55);
  }

  &:disabled {
    opacity: 0.5;
    cursor: default;
  }

  .role-icon {
    width: 1.5em;
    height: 1.5em;
    background: center / contain no-repeat;
  }
}

.button-group {
  justify-content: flex-end;
  margin-top: 0.5em;
}
</style>
