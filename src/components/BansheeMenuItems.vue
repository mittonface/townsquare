<template>
  <!-- The Banshee's entries in a seat's token menu (#351): the storyteller
       says the Demon killed it (dead, two votes, never spends a ghost vote,
       optionally announced to everyone), or undoes it. Rendered inside the
       token menu's list (Player.vue), whose styles it uses. -->
  <template v-if="item === 'kill'">
    <li>
      <button type="button" data-test="token-menu-banshee" @click="kill">
        <font-awesome-icon icon="ghost" />
        Banshee killed by the Demon
      </button>
    </li>
    <li class="banshee-announce">
      <label>
        <input
          v-model="announce"
          type="checkbox"
          data-test="token-menu-banshee-announce"
        />
        Tell everyone
      </label>
    </li>
  </template>
  <li v-else-if="item === 'undo'">
    <button type="button" data-test="token-menu-banshee-undo" @click="undo">
      <font-awesome-icon icon="arrow-rotate-left" />
      Undo Banshee killed by the Demon
    </button>
  </li>
</template>

<script>
import { sendOrToast, useGame } from "../game";

export default {
  props: {
    seat: { type: String, required: true },
    /** `bansheeTokenItem`: "kill", "undo" or null. */
    item: { type: [String, null], default: null },
  },
  emits: ["close"],
  setup() {
    const game = useGame();
    return { send: (command) => sendOrToast(game, command) };
  },
  data() {
    return { announce: true };
  },
  methods: {
    async kill() {
      this.$emit("close");
      await this.send({
        type: "setBansheeKilled",
        seat: this.seat,
        killed: true,
        announce: this.announce,
      });
    },
    async undo() {
      this.$emit("close");
      await this.send({
        type: "setBansheeKilled",
        seat: this.seat,
        killed: false,
      });
    },
  },
};
</script>

<style lang="scss">
// the checkbox under its action, indented like the action's text
.token-menu li.banshee-announce {
  font-size: 90%;
  padding-left: 1.4em;
  cursor: default;

  label {
    cursor: pointer;
  }
}
</style>
