<template>
  <Modal
    class="shown-grimoire-modal"
    data-test="shown-grimoire"
    :show="!!grimoire"
    @close="close"
  >
    <h3>You are viewing the Grimoire</h3>
    <p class="hint">
      The storyteller is showing you the Grimoire, as it was when they showed
      it. Nobody else can tell. Close it when you're done.
    </p>
    <template v-if="grimoire">
      <ul class="seats">
        <li
          v-for="seat in grimoire.seats"
          :key="seat.id"
          :class="{ dead: seat.isDead, empty: !seat.role }"
          data-test="shown-grimoire-seat"
          :data-seat="seat.id"
          :data-role="seat.role?.id ?? ''"
          :data-alignment="seat.alignment"
        >
          <Token
            :role="seat.role || undefined"
            :alignmentIndex="seat.alignment"
            :aria-label="
              seat.role
                ? `${seat.name}: ${seat.role.name}${alignmentText(seat.alignment)}`
                : `${seat.name}: no character`
            "
          />
          <span class="name">
            <font-awesome-icon v-if="seat.isDead" icon="skull" title="Dead" />
            {{ seat.name }}
          </span>
          <ul v-if="seat.reminders.length" class="reminders">
            <li
              v-for="(reminder, index) in seat.reminders"
              :key="index"
              class="reminder"
              data-test="shown-grimoire-reminder"
            >
              <span
                class="icon"
                :style="{
                  backgroundImage: cssUrl(
                    getImage(reminderToken(view, reminder), 0, ui),
                  ),
                }"
              ></span>
              <span class="text">{{ reminder.text }}</span>
            </li>
          </ul>
        </li>
      </ul>
      <h4>Demon bluffs</h4>
      <ul class="bluffs" data-test="shown-grimoire-bluffs">
        <li
          v-for="(bluff, index) in grimoire.bluffs"
          :key="index"
          :class="{ empty: !bluff }"
          data-test="shown-grimoire-bluff"
          :data-role="bluff?.id ?? ''"
        >
          <Token :role="bluff || undefined" />
        </li>
      </ul>
    </template>
    <div class="button-group">
      <button
        type="button"
        class="button"
        data-test="shown-grimoire-close"
        @click="close"
      >
        Close
      </button>
    </div>
  </Modal>
</template>

<script>
// The Grimoire a storyteller is showing this player (#353: the Spy, the
// Widow): read-only, a snapshot from when it was shown. Only this player's
// view holds it (engine/view.ts). Closing it tells the engine
// (closeGrimoire), so it stays closed until shown again.
import Modal from "./Modal.vue";
import Token from "../Token.vue";
import cssUrl from "../../utils/cssUrl";
import { getImage } from "../../utils/roleImage";
import { reminderToken, sendOrToast, shownGrimoire, useGame } from "../../game";
import { useUiStore } from "../../stores/ui";

export default {
  components: { Modal, Token },
  setup() {
    const game = useGame();
    return {
      view: game.view,
      ui: useUiStore(),
      send: (command) => sendOrToast(game, command),
    };
  },
  computed: {
    grimoire() {
      return shownGrimoire(this.view);
    },
  },
  mounted() {
    document.addEventListener("keydown", this.escape);
  },
  beforeUnmount() {
    document.removeEventListener("keydown", this.escape);
  },
  methods: {
    /** Escape closes it, as it does the app's other modals. */
    escape(event) {
      if (event.key === "Escape" && this.grimoire) this.close();
    },
    cssUrl,
    getImage,
    reminderToken,
    alignmentText(alignment) {
      if (alignment === 1) return " (good)";
      if (alignment === 2) return " (evil)";
      return "";
    },
    close() {
      if (this.view.shownGrimoire) this.send({ type: "closeGrimoire" });
    },
  },
};
</script>

<style scoped lang="scss">
@import "../../vars.scss";

.shown-grimoire-modal :deep(.modal) {
  max-width: 900px;
  text-align: center;
}

h3 {
  margin-bottom: 8px;
}

h4 {
  margin: 6px 0;
}

.hint {
  margin: 0 0 12px;
  font-style: italic;
}

.seats,
.bluffs {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 12px;
  margin-bottom: 10px;
  padding: 0;

  > li {
    list-style: none;
    width: 100px;
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  // the ability's hover text would spill out of the small tokens
  :deep(.token .ability) {
    display: none;
  }
  :deep(.token) {
    cursor: default;
  }
}

.seats > li.empty :deep(.token),
.bluffs > li.empty :deep(.token) {
  opacity: 0.4;
}

.seats > li.dead :deep(.token) {
  filter: grayscale(0.7);
}

.name {
  margin-top: 6px;
  font-weight: bold;
  max-width: 100%;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.reminders {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 4px;
  padding: 0;
  margin-top: 4px;
}

.reminder {
  list-style: none;
  position: relative;
  width: 44px;
  height: 44px;
  border-radius: 50%;
  border: 2px solid black;
  background: url("../../assets/reminder.webp") center center;
  background-size: 100%;
  overflow: hidden;

  .icon {
    position: absolute;
    inset: 0 5% 25%;
    background-size: 100%;
    background-position: center 0;
    background-repeat: no-repeat;
  }

  .text {
    position: absolute;
    left: 0;
    right: 0;
    bottom: 4px;
    color: black;
    font-size: 8px;
    line-height: 1;
    font-weight: bold;
    text-align: center;
  }
}

@media (max-width: 480px) {
  .seats > li,
  .bluffs > li {
    width: 76px;
  }
}
</style>
