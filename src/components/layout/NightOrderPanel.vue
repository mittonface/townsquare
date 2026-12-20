<template>
  <div class="night-panel" data-test="night-panel" :data-night="night">
    <ol>
      <li
        v-for="row in rows"
        :key="row.id"
        class="row"
        :class="row.team"
        data-test="night-row"
        :data-role="row.id"
      >
        <span
          class="icon"
          :style="{ backgroundImage: cssUrl(imageOf(row)) }"
        ></span>
        <span class="text">
          <span class="name">{{ row.name }}</span>
          <button
            v-if="wakeSeats(row).length"
            type="button"
            class="wake"
            :title="`Wake ${row.name}`"
            :aria-label="`Wake ${row.name}`"
            data-test="night-order-wake"
            @click="wake(row)"
          >
            <font-awesome-icon icon="eye" />
          </button>
          <span v-if="row.players.length" class="players">
            <template v-if="isStoryteller">
              <button
                v-for="player in row.players"
                :key="player.seat"
                type="button"
                class="player"
                data-test="night-responded"
                :class="{ dead: player.isDead }"
                :aria-pressed="!!row.responded[player.seat]"
                :title="'Mark ' + player.name + ' as woken tonight'"
                @click="setResponded(player.seat, row)"
              >
                <font-awesome-icon
                  :icon="[
                    'fas',
                    row.responded[player.seat] ? 'square-check' : 'square',
                  ]"
                />
                {{ player.name }}
              </button>
            </template>
            <template v-else>{{
              row.players.map((p) => p.name).join(", ")
            }}</template>
          </span>
          <!-- the script's own wording, formatted as the night sheet does -->
          <span
            v-if="expanded && row.reminder"
            class="ability"
            data-test="night-reminder"
            v-html="formatNightReminder(row.reminder)"
          ></span>
        </span>
      </li>
    </ol>
  </div>
</template>

<script>
// The FIRST NIGHT and OTHER NIGHTS tabs (#148): the night order, compact
// (icon and name) or expanded (with the storyteller's reminder), as the
// night order sheet has it (src/game/nightSheet.ts). Storytellers tick off
// whom they woke, as on the sheet.
import formatNightReminder from "../../utils/formatNightReminder";
import cssUrl from "../../utils/cssUrl";
import { nightMarkerUrl } from "../../utils/assets";
import { getImage } from "../../utils/roleImage";
import {
  canWake,
  isStoryteller,
  nightSheet,
  sendOrToast,
  useGame,
} from "../../game";
import { useUiStore } from "../../stores/ui";

export default {
  props: {
    night: { type: String, required: true }, // "first" | "other"
    expanded: { type: Boolean, default: false },
  },
  setup() {
    const game = useGame();
    return {
      view: game.view,
      ui: useUiStore(),
      send: (command) => sendOrToast(game, command),
    };
  },
  computed: {
    isStoryteller() {
      return isStoryteller(this.view);
    },
    rows() {
      return nightSheet(this.view)[this.night];
    },
  },
  methods: {
    cssUrl,
    formatNightReminder,
    imageOf(row) {
      return row.image
        ? getImage(row.image, 0, this.ui)
        : nightMarkerUrl(row.id);
    },
    /** Open the Wake panel for every seat holding this character (#397). */
    wakeSeats(row) {
      return row.players
        .map((p) => p.seat)
        .filter((s) => canWake(this.view, s));
    },
    wake(row) {
      this.ui.wakeSeats = this.wakeSeats(row);
    },
    async setResponded(seat, row) {
      await this.send({
        type: "setNightResponded",
        seat,
        roleId: row.id,
        responded: !row.responded[seat],
      });
    },
  },
};
</script>

<style scoped lang="scss">
@import "./parchment.scss";

.players {
  font-size: 85%;
  font-style: italic;
}

.wake {
  background: none;
  border: none;
  padding: 0 4px;
  font: inherit;
  color: inherit;
  cursor: pointer;
  &:hover,
  &:focus-visible {
    color: $demon;
  }
}

.player {
  background: none;
  border: none;
  padding: 0 6px 0 0;
  font: inherit;
  color: inherit;
  cursor: pointer;
  &.dead {
    text-decoration: line-through;
  }
  &:hover,
  &:focus-visible {
    color: $demon;
  }
}

.ability :deep(.reminder-token) {
  display: inline-block;
  vertical-align: middle;
  height: 1.2em;
  width: 1.2em;
  border: 1px solid currentColor;
  border-radius: 50%;
  background: url("../../assets/reminder.webp") no-repeat 50%;
  background-size: 100%;
}
</style>
