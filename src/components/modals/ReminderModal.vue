<template>
  <Modal :show="isDisplayed" @close="ui.toggleModal('reminder')">
    <h3>Choose a reminder token:</h3>
    <ul class="reminders">
      <li
        v-for="reminder in availableReminders"
        v-press
        class="reminder"
        data-test="reminder-option"
        :aria-label="reminder.name"
        :class="[reminder.id, { match: queryMatches(reminder.name) }]"
        :key="reminder.id + ' ' + reminder.name"
        @click="addReminder(reminder)"
      >
        <span
          class="icon"
          :style="{ backgroundImage: cssUrl(getImage(reminder, 0, ui)) }"
        ></span>
        <span class="text">{{ reminder.name }}</span>
      </li>
    </ul>
    <input
      ref="searchInput"
      class="reminder-search"
      data-test="reminder-search"
      aria-label="Search reminders"
      placeholder="Search"
      v-model="query"
      @keyup="keyup"
    />
  </Modal>
</template>

<script>
import cssUrl from "../../utils/cssUrl";
import { getImage } from "../../utils/roleImage";
import Modal from "./Modal.vue";
import {
  availableReminders,
  isStoryteller,
  myNotebook,
  notebookWithReminder,
  reminderToken,
  sendOrToast,
  useGame,
} from "../../game";
import { useUiStore } from "../../stores/ui";
import { press } from "../../utils/press.ts";

export default {
  components: { Modal },
  directives: { press },
  setup() {
    const game = useGame();
    return {
      view: game.view,
      ui: useUiStore(),
      send: (command) => sendOrToast(game, command),
    };
  },
  props: {
    /** The seat to add a reminder to. */
    seat: { type: [String, null], default: null },
  },
  computed: {
    isStoryteller() {
      return isStoryteller(this.view);
    },
    /** Token data for each offer: `{ id, name, ... }` plus the engine `reminder`. */
    availableReminders() {
      // a player's "other characters" offer their reminders too
      const playerBluffs = this.isStoryteller
        ? []
        : myNotebook(this.view)?.bluffs ?? [];
      return availableReminders(this.view, playerBluffs).map((reminder) => ({
        ...reminderToken(this.view, reminder),
        reminder,
      }));
    },
    isDisplayed() {
      return (
        this.ui.modals.reminder &&
        !!this.seat &&
        !!this.view.public.seatsById[this.seat]
      );
    },
  },
  data() {
    return {
      query: "",
    };
  },
  methods: {
    cssUrl,
    getImage,
    async addReminder({ reminder }) {
      const seat = this.seat;
      if (!seat) return;
      if (reminder.roleId === "custom") {
        const text = await this.$dialog.prompt("Add a custom reminder note");
        if (!text) return;
        reminder = { roleId: "custom", text };
      }
      if (this.isStoryteller) {
        if (!(await this.send({ type: "addReminder", seat, reminder }))) return;
      } else {
        // a player's own note, in their notebook
        const notebook = myNotebook(this.view);
        if (!notebook) return;
        const notes = notebookWithReminder(notebook, seat, reminder);
        if (!(await this.send({ type: "saveNotebook", notebook: notes }))) {
          return;
        }
      }
      this.ui.toggleModal("reminder");
    },
    keyup(event) {
      // Escape closes the modal even from here: the app's own shortcut
      // ignores keys while typing.
      if (event.key === "Esc" || event.key === "Escape") {
        event.stopPropagation();
        this.ui.toggleModal("reminder");
        return;
      }
      event.stopPropagation();
      // If there's a unique match and the user presses Enter, select that reminder.
      if (event.key === "Enter") {
        const matchingReminders = this.availableReminders.filter((r) =>
          this.queryMatches(r.name),
        );
        if (matchingReminders.length === 1) {
          this.addReminder(matchingReminders[0]);
        }
      }
    },
    queryMatches(name) {
      // A search query matches if, after removing all non-word characters,
      // it is a case-insensitive prefix of the character name.
      const simplify = (str) => str.replaceAll(/\W+/g, "").toLowerCase();
      return simplify(name || "").startsWith(simplify(this.query));
    },
  },
  watch: {
    isDisplayed(shown) {
      this.query = "";
      if (!shown) return;
      this.$nextTick(() =>
        /** @type {HTMLInputElement | undefined} */ (
          this.$refs.searchInput
        )?.focus(),
      );
    },
  },
};
</script>

<style scoped lang="scss">
ul.reminders .reminder {
  background: url("../../assets/reminder.webp") center center;
  background-size: 100%;
  width: 14vh;
  height: 14vh;
  max-width: 100px;
  max-height: 100px;
  display: flex;
  justify-content: center;
  align-items: center;
  margin: 1%;

  border-radius: 50%;
  border: 3px solid black;
  box-shadow: 0 0 10px rgba(0, 0, 0, 0.5);
  cursor: pointer;
  line-height: 100%;
  transition: transform 500ms ease;

  .icon {
    position: absolute;
    top: 0;
    width: 90%;
    height: 80%;
    background-size: 100%;
    background-position: center center;
    background-repeat: no-repeat;
  }

  .text {
    color: black;
    font-size: 65%;
    font-weight: bold;
    text-align: center;
    top: 28%;
    width: 80%;
    line-height: 1;
    @media (orientation: portrait) {
      font-size: 100%;
    }
  }

  &:hover,
  &:focus-visible {
    transform: scale(1.2);
  }
  &:focus-visible {
    outline: 2px solid #008cf7;
    outline-offset: 2px;
  }

  &:not(.match) {
    opacity: 0.4;
  }
}

input.reminder-search {
  display: block;
  width: 100%;
  background: transparent;
  border: solid white;
  border-width: 0 0 1px 0;
  outline: none;
  color: white;
  font-size: 1em;
  touch-action: none;

  &:not(:focus) {
    border-bottom-color: #777;
  }
}
</style>
