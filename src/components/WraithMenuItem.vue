<template>
  <!-- The storyteller's Wraith entry in that seat's token menu (#354): the
       Wraith's eyes now, and the catch chance, which it sets. Rendered
       inside the token menu's list (Player.vue), whose styles it uses. Its
       rule's on/off switch is CharacterRuleToggle's. -->
  <li v-if="shown">
    <button
      type="button"
      data-test="token-menu-wraith-chance"
      :data-chance="chance"
      :data-mode="mode"
      :title="`The Wraith's eyes: ${modeWords}. Each wake it watches with open eyes has this chance of being caught.`"
      @click="setChance"
    >
      <font-awesome-icon icon="eye-low-vision" />
      {{ modeWords }} · catch {{ chance }}%
    </button>
  </li>
</template>

<script>
import {
  sendOrToast,
  seatIsWraith,
  seatWraithMode,
  useGame,
  wraithCatchChance,
  wraithModeWords,
} from "../game";
import { dialog } from "../utils/dialog";

export default {
  props: {
    seat: { type: String, required: true },
  },
  emits: ["close"],
  setup() {
    const game = useGame();
    return { view: game.view, send: (command) => sendOrToast(game, command) };
  },
  computed: {
    shown() {
      return seatIsWraith(this.view, this.seat) && this.chance !== null;
    },
    chance() {
      return wraithCatchChance(this.view);
    },
    mode() {
      return seatWraithMode(this.view, this.seat);
    },
    modeWords() {
      return `Wraith: ${wraithModeWords(this.mode).toLowerCase()}`;
    },
  },
  methods: {
    async setChance() {
      this.$emit("close");
      const answer = await dialog.prompt(
        "Wraith catch chance, in percent (0 to 100): each wake it watches with its eyes open is caught this often.",
        this.chance,
      );
      if (answer === null) return;
      const chance = Number(answer.trim());
      if (!Number.isInteger(chance) || chance < 0 || chance > 100) {
        dialog.toast("The catch chance is a whole number from 0 to 100.", {
          type: "error",
        });
        return;
      }
      if (chance !== this.chance) {
        await this.send({ type: "setWraithCatchChance", chance });
      }
    },
  },
};
</script>
