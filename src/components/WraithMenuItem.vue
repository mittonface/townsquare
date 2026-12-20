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
      :title="chanceTitle"
      @click="setChance"
    >
      <font-awesome-icon icon="eye-low-vision" />
      {{ modeWords }} · catch {{ chance }}%
    </button>
  </li>
  <!-- the game's Wraith style (#395): watching wakes on screen, or
       listening in on the storytellers' night chats -->
  <li v-if="shown">
    <button
      type="button"
      data-test="token-menu-wraith-style"
      :data-style="style"
      :title="styleTitle"
      @click="switchStyle"
    >
      <font-awesome-icon :icon="styleIcon" />
      Wraith plays {{ styleWords }}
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
  wraithStyle,
  wraithStyleWords,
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
    style() {
      return wraithStyle(this.view) ?? "screen";
    },
    styleIcon() {
      return this.style === "voice" ? "headphones" : "eye";
    },
    styleWords() {
      return wraithStyleWords(this.style);
    },
    styleTitle() {
      return this.style === "voice"
        ? "The Wraith listens in on your night chats (hidden, or obviously). Click to have it watch the night wakes on screen instead."
        : "The Wraith watches the night wakes on screen. Click to have it listen in on your night chats instead.";
    },
    chanceTitle() {
      const what =
        this.style === "voice"
          ? "Each good player you invite into a night chat it listens in on has this chance of catching it."
          : "Each wake it watches with open eyes has this chance of being caught.";
      return `The Wraith: ${wraithModeWords(this.mode, this.style).toLowerCase()}. ${what}`;
    },
    modeWords() {
      return `Wraith: ${wraithModeWords(this.mode, this.style).toLowerCase()}`;
    },
  },
  methods: {
    async switchStyle() {
      this.$emit("close");
      await this.send({
        type: "setWraithStyle",
        style: this.style === "voice" ? "screen" : "voice",
      });
    },
    async setChance() {
      this.$emit("close");
      const answer = await dialog.prompt(
        this.style === "voice"
          ? "Wraith catch chance, in percent (0 to 100): each good player you invite into a night chat it listens in on catches it this often."
          : "Wraith catch chance, in percent (0 to 100): each wake it watches with its eyes open is caught this often.",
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
