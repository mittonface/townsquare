<template>
  <!-- An NPC token's menu (#358): what the storyteller can do with this
       Fabled or Loric. Reusable: npcMenuItems (src/game/npcMenu.ts) says
       what it offers. -->
  <ul class="npc-menu" data-test="npc-menu" data-npc-menu-keep>
    <li v-if="items.pick === 'fiddler'">
      <button type="button" data-test="npc-menu-fiddler-vote" @click="fiddler">
        <font-awesome-icon icon="hand-point-right" />
        Start Fiddler vote
      </button>
    </li>
    <li v-if="items.remove">
      <button type="button" data-test="npc-menu-remove" @click="remove">
        <font-awesome-icon icon="circle-xmark" />
        Remove
      </button>
    </li>
  </ul>
</template>

<script>
import { npcMenuItems } from "../../game/npcMenu.ts";
import { sendOrToast, useGame } from "../../game";
import { useUiStore } from "../../stores/ui";

export default {
  props: {
    roleId: { type: String, required: true },
  },
  emits: ["close"],
  setup() {
    const game = useGame();
    return {
      view: game.view,
      ui: useUiStore(),
      send: (command) => sendOrToast(game, command),
    };
  },
  computed: {
    items() {
      return npcMenuItems(this.view, this.roleId);
    },
  },
  methods: {
    /**
     * The Fiddler's vote: the storyteller then clicks the two contenders on
     * the town square (PickSeat), which starts it.
     */
    fiddler() {
      this.ui.pickSetup = { kind: "fiddler", contenders: [] };
      this.$emit("close");
    },
    async remove() {
      this.$emit("close");
      await this.send({ type: "removeNpc", roleId: this.roleId });
    },
  },
};
</script>

<style scoped lang="scss">
// in the panel's flow, under its token (a popup would be clipped by the
// panel's scrolling)
.npc-menu {
  margin: 0;
  padding: 2px 6px;
  list-style: none;
  width: max-content;
  background: rgba(0, 0, 0, 0.85);
  border: 3px solid #000;
  border-radius: 10px;
  box-shadow: 0 0 5px rgba(0, 0, 0, 0.5);
  font-size: 90%;

  button {
    display: block;
    width: 100%;
    margin: 0;
    padding: 2px 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    white-space: nowrap;
    cursor: pointer;

    &:hover,
    &:focus-visible {
      color: red;
    }
    &:focus-visible {
      outline: 2px solid #008cf7;
    }
  }

  svg {
    width: 1.1em;
    margin-right: 6px;
  }
}
</style>
