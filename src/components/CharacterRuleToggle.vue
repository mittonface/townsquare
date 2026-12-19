<template>
  <!-- the storyteller's switch for a character's rule (#349), an entry of
       that character's token menu (Player.vue, #290) -->
  <li v-if="seatRule">
    <button
      type="button"
      data-test="token-menu-character-rule"
      :data-rule="seatRule.rule"
      :data-on="seatRule.on ? 'true' : 'false'"
      :disabled="busy"
      @click="toggle"
    >
      <font-awesome-icon :icon="entry.icon" />
      {{ entry.label }}
    </button>
  </li>
</template>

<script>
// One entry, for whatever rule the seat's character turns on
// (src/game/characterRules.ts): Voudon, Organ Grinder and the rest add a
// row to CHARACTER_RULE_TEXT, not a component.
import { CHARACTER_RULE_TEXT, seatCharacterRule } from "../game/characterRules";
import { sendOrToast, useGame } from "../game";

export default {
  props: {
    seat: {
      type: String,
      required: true,
    },
  },
  setup() {
    const game = useGame();
    return {
      view: game.view,
      send: (command) => sendOrToast(game, command),
    };
  },
  data() {
    return { busy: false };
  },
  computed: {
    seatRule() {
      return seatCharacterRule(this.view, this.seat);
    },
    entry() {
      const seatRule = this.seatRule;
      if (!seatRule) return { label: "", icon: "comments" };
      const text = CHARACTER_RULE_TEXT[seatRule.rule];
      return seatRule.on ? text.turnOff : text.turnOn;
    },
  },
  methods: {
    async toggle() {
      if (!this.seatRule || this.busy) return;
      this.busy = true;
      try {
        await this.send({
          type: "setCharacterRule",
          rule: this.seatRule.rule,
          on: !this.seatRule.on,
        });
      } finally {
        this.busy = false;
      }
    },
  },
};
</script>
