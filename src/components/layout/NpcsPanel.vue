<template>
  <div class="npcs" data-test="npcs-panel">
    <p v-if="!npcs.length" class="empty">No NPCs in play.</p>
    <ul>
      <li
        v-for="role in npcs"
        :key="role.id"
        data-test="npc"
        :data-role="role.id"
        :class="{ removable: isStoryteller }"
      >
        <div
          class="token-wrap"
          :title="isStoryteller ? 'Remove ' + role.name : role.name"
          @click="removeNpc(role)"
        >
          <Token :role="role"></Token>
        </div>
        <div class="text">
          <span class="name">
            {{ role.name }}
            <span
              v-if="isStoryteller && ui.isNightOrder && nightNumbers[role.id]"
              class="night"
            >
              <em
                v-if="nightNumbers[role.id].first"
                class="first"
                title="First night"
                >{{ nightNumbers[role.id].first }}</em
              >
              <em
                v-if="nightNumbers[role.id].other"
                class="other"
                title="Other nights"
                >{{ nightNumbers[role.id].other }}</em
              >
            </span>
          </span>
          <span class="ability">{{ role.ability }}</span>
        </div>
      </li>
    </ul>
    <button
      v-if="isStoryteller"
      type="button"
      class="add"
      data-test="npcs-add"
      @click="ui.toggleModal('npc')"
    >
      <font-awesome-icon icon="dragon" /> Add NPCs
    </button>
  </div>
</template>

<script>
// The NPCS tab (#148): the Fabled and Loric in play, with their abilities.
// A storyteller removes one by clicking its token and adds more from here
// (the NPC modal), and sees their night order numbers.
import Token from "../Token.vue";
import {
  isStoryteller,
  npcsInPlay,
  sendOrToast,
  useGame,
  viewNightNumbers,
} from "../../game";
import { useUiStore } from "../../stores/ui";

export default {
  components: { Token },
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
    npcs() {
      return npcsInPlay(this.view);
    },
    nightNumbers() {
      return viewNightNumbers(this.view);
    },
  },
  methods: {
    async removeNpc(role) {
      if (!this.isStoryteller) return;
      await this.send({ type: "removeNpc", roleId: role.id });
    },
  },
};
</script>

<style scoped lang="scss">
@import "../../vars.scss";

.npcs {
  padding: 8px 10px 10px;
  overflow-y: auto;
}

.empty {
  margin: 0 0 8px;
  opacity: 0.7;
  font-style: italic;
}

li {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 4px 0;
}

.token-wrap {
  flex: 0 0 auto;
  width: 64px;
  height: 64px;

  .token {
    width: 100%;
    height: 100%;
    font-size: 60%;
  }
  :deep(.token .ability) {
    display: none;
  }
}

// a storyteller's click removes the NPC: a cross over the token on hover
.removable .token-wrap {
  cursor: pointer;
  &:hover::after {
    content: "";
    position: absolute;
    inset: 0;
    background: url("../../assets/x.webp") center / 100% no-repeat;
    z-index: 2;
  }
}

.text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  .name {
    font-weight: bold;
    color: $fabled;
  }
  .ability {
    font-size: 90%;
    opacity: 0.85;
  }
}

.night em {
  display: inline-block;
  min-width: 1.6em;
  margin-left: 4px;
  border-radius: 0.8em;
  font-style: normal;
  font-size: 80%;
  text-align: center;
  color: white;
  &.first {
    background: $townsfolk;
  }
  &.other {
    background: $demon;
  }
}

.add {
  margin-top: 8px;
  padding: 3px 12px;
  border-radius: 12px;
  border: 1px solid white;
  background: transparent;
  color: white;
  cursor: pointer;
  font: inherit;
  &:hover,
  &:focus-visible {
    color: red;
    border-color: red;
  }
}
</style>
