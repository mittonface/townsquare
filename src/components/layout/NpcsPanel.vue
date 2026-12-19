<template>
  <div class="npcs" data-test="npcs-panel">
    <p v-if="!npcs.length" class="empty">No NPCs in play.</p>
    <ul>
      <li
        v-for="role in npcs"
        :key="role.id"
        data-test="npc"
        :data-role="role.id"
        :class="{ 'has-menu': hasMenu(role) }"
      >
        <!-- a click opens its menu (#358): Remove, and what the NPC runs -->
        <div
          class="token-wrap"
          data-test="npc-token"
          data-npc-menu-keep
          v-press="hasMenu(role)"
          :title="role.name"
          :aria-label="hasMenu(role) ? `${role.name}: token menu` : undefined"
          :aria-expanded="
            hasMenu(role) ? (menu === role.id ? 'true' : 'false') : undefined
          "
          @click="toggleMenu(role)"
        >
          <Token :role="role"></Token>
          <span v-if="used(role)" class="used" data-test="npc-used">Used</span>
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
        <NpcTokenMenu
          v-if="menu === role.id"
          :role-id="role.id"
          @close="menu = null"
        />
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
// A storyteller clicks a token for its menu (#358: Remove, Start Fiddler
// vote), adds more from here (the NPC modal), and sees their night order
// numbers.
import Token from "../Token.vue";
import NpcTokenMenu from "./NpcTokenMenu.vue";
import { press } from "../../utils/press.ts";
import { hasNpcMenu, npcUsed } from "../../game/npcMenu.ts";
import {
  isStoryteller,
  npcsInPlay,
  sendOrToast,
  useGame,
  viewNightNumbers,
} from "../../game";
import { useUiStore } from "../../stores/ui";

export default {
  components: { NpcTokenMenu, Token },
  directives: { press },
  setup() {
    const game = useGame();
    return {
      view: game.view,
      ui: useUiStore(),
      send: (command) => sendOrToast(game, command),
    };
  },
  data() {
    return {
      // the NPC whose menu is open: one at a time
      menu: /** @type {string | null} */ (null),
    };
  },
  created() {
    if (typeof document === "undefined") return;
    document.addEventListener("click", this.clickAway);
    document.addEventListener("keydown", this.escape);
  },
  beforeUnmount() {
    document.removeEventListener("click", this.clickAway);
    document.removeEventListener("keydown", this.escape);
  },
  watch: {
    // the menu goes with its NPC, or when it has nothing left to offer
    view() {
      if (this.menu === null) return;
      const role = this.npcs.find((r) => r.id === this.menu);
      if (!role || !this.hasMenu(role)) this.menu = null;
    },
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
    hasMenu(role) {
      return hasNpcMenu(this.view, role.id);
    },
    used(role) {
      return npcUsed(this.view, role.id);
    },
    toggleMenu(role) {
      if (!this.hasMenu(role)) return;
      this.menu = this.menu === role.id ? null : role.id;
    },
    clickAway(event) {
      if (this.menu === null) return;
      if (event.target?.closest?.("[data-npc-menu-keep]")) return;
      this.menu = null;
    },
    escape(event) {
      if (this.menu !== null && event.key === "Escape") this.menu = null;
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
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  padding: 4px 0;

  .npc-menu {
    flex-basis: 100%;
    margin-left: 72px;
  }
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

// a storyteller's click opens the token's menu
.has-menu .token-wrap {
  cursor: pointer;
  border-radius: 50%;
  &:hover,
  &:focus-visible {
    box-shadow: 0 0 0 2px $fabled;
  }
  &:focus-visible {
    outline: 2px solid #008cf7;
  }
}

.token-wrap {
  position: relative;
}

// the Fiddler's once-per-game vote has run (#358); a restart still works
.used {
  position: absolute;
  left: 50%;
  bottom: -4px;
  translate: -50% 0;
  padding: 0 6px;
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.85);
  border: 1px solid $fabled;
  font-size: 70%;
  font-weight: bold;
  text-transform: uppercase;
  z-index: 3;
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
