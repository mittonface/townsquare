<template>
  <!-- A seat's token menu entry (#389): open the storyteller's Wake panel
       for this seat's player. Rendered inside the token menu's list
       (Player.vue), whose styles it uses. -->
  <li>
    <button type="button" data-test="token-menu-wake" @click="wake">
      <font-awesome-icon icon="eye" />
      Wake player
    </button>
  </li>
</template>

<script>
import { useUiStore } from "../stores/ui";

export default {
  props: {
    seat: { type: String, required: true },
  },
  emits: ["close"],
  setup() {
    return { ui: useUiStore() };
  },
  methods: {
    wake() {
      this.$emit("close");
      this.ui.wakeSeats = [this.seat];
    },
  },
};
</script>
