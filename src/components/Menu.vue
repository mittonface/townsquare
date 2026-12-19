<template>
  <div id="controls" data-test="controls">
    <!-- Vue 3 drops whitespace after an interpolation that ends an element,
         so the counters add their trailing space explicitly -->
    <button
      type="button"
      class="nomlog-summary"
      data-test="vote-history-toggle"
      v-show="isStoryteller && history.length"
      @click="ui.toggleModal('voteHistory')"
      :title="historyTitle"
      :aria-label="`Vote history: ${historyTitle}`"
    >
      <font-awesome-icon icon="book-skull" />
      {{ history.length + " " }}
    </button>
    <VoiceToggles />
    <button
      type="button"
      class="session"
      data-test="session-indicator"
      :class="{
        spectator: !isStoryteller,
        reconnecting: live.reconnecting,
      }"
      :data-status="
        live.connected
          ? 'connected'
          : live.reconnecting
            ? 'reconnecting'
            : 'connecting'
      "
      :data-role="isStoryteller ? 'storyteller' : 'player'"
      @click="toggleSessionInfo"
      :title="sessionTitle"
      :aria-label="`Session info: ${sessionTitle}`"
      aria-controls="session-info"
      :aria-expanded="pressed(sessionInfo)"
    >
      <font-awesome-icon icon="wifi" />
      <span class="count" data-test="connected-count">{{
        connectedCount
      }}</span>
    </button>
    <SessionInfo
      v-if="sessionInfo"
      @close="closeSessionInfo"
      @leave="leaveSession"
    />
    <div class="menu" data-test="menu" :class="{ open: ui.isMenuOpen }">
      <button
        type="button"
        class="toggle"
        data-test="menu-toggle"
        aria-label="Menu"
        aria-controls="menu-items"
        :aria-expanded="ui.isMenuOpen ? 'true' : 'false'"
        @click="ui.toggleMenu()"
      >
        <font-awesome-icon icon="gear" />
      </button>
      <!-- closed, the panel is turned away: out of the tab order too -->
      <div id="menu-items" class="panel" :inert="!ui.isMenuOpen">
        <h2 class="headline" data-test="menu-title">{{ current.title }}</h2>
        <ul class="rows">
          <li v-for="row in rows" :key="row.id">
            <a
              v-if="row.href"
              class="item"
              :data-test="`menu-item-${row.id}`"
              :href="row.href"
              target="_blank"
              rel="noopener"
            >
              <span class="label">{{ row.label }}</span>
              <span class="key icon" aria-hidden="true">
                <font-awesome-icon :icon="row.icon" />
              </span>
            </a>
            <button
              v-else
              type="button"
              class="item"
              :data-test="`menu-item-${row.id}`"
              :disabled="!row.available"
              :aria-pressed="
                row.pressed === undefined ? undefined : pressed(row.pressed)
              "
              :aria-keyshortcuts="row.ariaKey"
              @click="row.run()"
            >
              <span class="label">{{ row.label }}</span>
              <!-- a setting's state, as Settings' switches show it (#332) -->
              <span
                v-if="row.toggle"
                class="state"
                :class="{ on: row.pressed }"
                data-test="menu-item-state"
                aria-hidden="true"
                >{{ row.pressed ? "ON" : "OFF" }}</span
              >
              <kbd v-if="row.key" class="key">{{ row.key }}</kbd>
              <span v-else-if="row.icon" class="key icon" aria-hidden="true">
                <font-awesome-icon :icon="row.icon" />
              </span>
            </button>
          </li>
        </ul>
        <nav class="tabs" aria-label="Menu sections">
          <button
            v-for="t in tabs"
            :key="t.name"
            type="button"
            :class="{ active: tab === t.name }"
            :data-test="`menu-tab-${t.name}`"
            :title="t.label"
            :aria-pressed="pressed(tab === t.name)"
            @click="tab = t.name"
          >
            <font-awesome-icon :icon="t.icon" />
            <span class="tab-label">{{ t.label }}</span>
          </button>
        </nav>
      </div>
    </div>
  </div>
</template>

<script>
// The cog menu (#240): three tabs along the bottom (New Game, During Game,
// App), each a titled list of rows with a key badge or an icon; greyed rows
// are unavailable. The rows (and what their keys do) are in menuRows.ts.
// Everything else the menu used to hold is in Settings [Q].
import { isStoryteller, useGame, useSession } from "../game";
import { useUiStore } from "../stores/ui";
import VoiceToggles from "./VoiceToggles.vue";
import SessionInfo from "./SessionInfo.vue";
import { useMenuRows } from "./menu/menuRows.ts";
import { connectedCount } from "../utils/sessionInfo.ts";

export default {
  components: { VoiceToggles, SessionInfo },
  setup() {
    const game = useGame();
    const session = useSession();
    const { tabs, actions } = useMenuRows();
    return {
      view: game.view,
      ui: useUiStore(),
      live: session.state, // the live session: connected, reconnecting, ping
      tabs,
      actions,
    };
  },
  data() {
    return {
      tab: "new-game",
      sessionInfo: false, // the wifi icon's session-info panel (#312)
    };
  },
  computed: {
    isStoryteller() {
      return isStoryteller(this.view);
    },
    current() {
      return this.tabs.find((t) => t.name === this.tab) ?? this.tabs[0];
    },
    /** The current tab's rows this viewer gets (greyed ones included). */
    rows() {
      return this.current.rows.filter((row) => row.shown);
    },
    historyTitle() {
      const n = this.history.length;
      return `${n} recent ${n == 1 ? "nomination" : "nominations"}`;
    },
    sessionTitle() {
      const n = this.connectedCount;
      const ping = this.live.ping ? ` (${this.live.ping}ms latency)` : "";
      return `${n} ${n === 1 ? "person" : "people"} connected to this session${ping}`;
    },
    history() {
      return this.view.grimoire?.voteHistory ?? [];
    },
    /** Everyone connected to the live game, the viewer included. */
    connectedCount() {
      return connectedCount(this.view);
    },
  },
  methods: {
    /** aria-pressed for a toggle. */
    pressed(on) {
      return on ? "true" : "false";
    },
    leaveSession() {
      return this.actions.leaveGame();
    },
    toggleSessionInfo() {
      this.sessionInfo = !this.sessionInfo;
    },
    /** Escape gives focus back to the icon; a click elsewhere keeps it there. */
    /** @param {{ refocus?: boolean }} [options] */
    closeSessionInfo({ refocus = false } = {}) {
      this.sessionInfo = false;
      if (refocus) {
        /** @type {HTMLElement | null} */ (
          this.$el.querySelector('[data-test="session-indicator"]')
        )?.focus();
      }
    },
  },
};
</script>

<style scoped lang="scss">
@import "../vars.scss";

// success animation
@keyframes greenToWhite {
  from {
    color: green;
  }
  to {
    color: white;
  }
}

// Controls
#controls {
  position: absolute;
  right: 3px;
  top: 3px;
  text-align: right;
  padding-right: 50px;
  z-index: 75;

  svg {
    filter: drop-shadow(0 0 5px rgba(0, 0, 0, 1));
    &.success {
      animation: greenToWhite 1s normal forwards;
      animation-iteration-count: 1;
    }
  }

  > button {
    display: inline-block;
    cursor: pointer;
    z-index: 5;
    margin-top: 7px;
    margin-left: 10px;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    line-height: inherit;
    &:focus-visible {
      outline: 2px solid white;
      border-radius: 4px;
    }
  }

  .nomlog-summary {
    color: $townsfolk;
  }

  .session {
    color: $demon;
    &.spectator {
      color: $townsfolk;
    }
    // how many people are connected, beside the connection icon
    .count {
      margin-left: 4px;
      color: white;
      text-shadow: 0 0 4px black;
    }
    &.reconnecting {
      animation: blink 1s infinite;
    }
  }
}

@keyframes blink {
  50% {
    opacity: 0.5;
    color: gray;
  }
}

.menu {
  width: 330px;
  transform-origin: 310px 22px;
  transition: transform 500ms cubic-bezier(0.68, -0.55, 0.27, 1.55);
  transform: rotate(-90deg);
  position: absolute;
  right: 0;
  top: 0;

  &.open {
    transform: rotate(0deg);
  }
  // closed, the panel is not drawn at all once it has turned away (#273)
  > .panel {
    visibility: hidden;
    transition: visibility 0s 500ms;
  }
  &.open > .panel {
    visibility: visible;
    transition-delay: 0s;
  }
  // closed, the turned-away panel still has a box down the right edge: let
  // clicks through it (to the text chat panel there), but not the cog's
  &:not(.open) {
    pointer-events: none;
  }

  // the cog
  > .toggle {
    pointer-events: auto;
    cursor: pointer;
    color: white;
    background: rgba(0, 0, 0, 0.5);
    border: 3px solid black;
    width: 40px;
    height: 50px;
    margin: 0 0 -8px auto;
    display: block;
    border-bottom: 0;
    border-radius: 10px 10px 0 0;
    padding: 5px 5px 15px;
    svg {
      display: block;
      width: 100%;
      height: 100%;
    }
    &:hover,
    &:focus-visible {
      color: red;
    }
    &:focus-visible {
      outline: 2px solid white;
    }
  }
}

// the panel: a titled list, and the tabs along the bottom
.panel {
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: rgba(0, 0, 0, 0.8);
  box-shadow: 0 0 10px black;
  border: 3px solid black;
  border-radius: 10px 0 10px 10px;
  color: white;
  text-align: left;

  @media (orientation: portrait) {
    font-size: 16px;
  }
}

.headline {
  margin: 0;
  padding: 4px 10px;
  font-size: 110%;
  text-align: center;
  border-bottom: 2px solid black;
  background: linear-gradient(
    to right,
    $townsfolk 0%,
    rgba(0, 0, 0, 0.5) 20%,
    rgba(0, 0, 0, 0.5) 80%,
    $demon 100%
  );
}

.rows {
  display: flex;
  flex-direction: column;
  padding: 4px 0;
  margin: 0;
  list-style-type: none;
  max-height: calc(100vh - 160px);
  overflow-y: auto;
}

// a row: the label, and its key badge or icon on the right
.item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  width: 100%;
  min-height: 32px;
  box-sizing: border-box;
  margin: 0;
  padding: 2px 10px;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  text-align: left;
  cursor: pointer;
  &:hover:not(:disabled),
  &:focus-visible {
    color: red;
    background: rgba(255, 255, 255, 0.06);
  }
  &:focus-visible {
    outline: 2px solid white;
    outline-offset: -3px;
  }
  &[aria-pressed="true"] .label {
    color: $outsider;
  }
  // greyed: unavailable now
  &:disabled {
    cursor: default;
    opacity: 0.35;
  }
}

.label {
  flex: 1 1 auto;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

// a link row (Source Code): looks like the other rows
a.item {
  text-decoration: none;
}

// a setting's on/off state (Secret Vote, #332)
.state {
  flex: 0 0 auto;
  min-width: 30px;
  padding: 0 5px;
  border-radius: 9px;
  background: rgba(255, 255, 255, 0.12);
  color: rgba(255, 255, 255, 0.7);
  font-size: 65%;
  line-height: 18px;
  text-align: center;
  letter-spacing: 0.5px;
  &.on {
    background: $outsider;
    color: black;
  }
}

.key {
  flex: 0 0 auto;
  min-width: 26px;
  padding: 0 6px;
  border: 1px solid rgba(255, 255, 255, 0.6);
  border-bottom-width: 2px;
  border-radius: 5px;
  background: rgba(255, 255, 255, 0.08);
  font-family: inherit;
  font-size: 70%;
  line-height: 20px;
  text-align: center;
  letter-spacing: 0.5px;
  &.icon {
    border-color: transparent;
    background: none;
    font-size: 85%;
  }
}

.tabs {
  display: flex;
  border-top: 3px solid black;
  button {
    flex: 1 1 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 2px;
    margin: 0;
    padding: 6px 0 4px;
    border: 0;
    border-right: 3px solid black;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
    transition: color 250ms;
    svg {
      height: 18px;
    }
    .tab-label {
      white-space: nowrap;
      font-size: 65%;
      text-transform: uppercase;
      letter-spacing: 0.5px;
    }
    &:hover,
    &:focus-visible {
      color: red;
    }
    &:focus-visible {
      outline: 2px solid white;
      outline-offset: -4px;
    }
    &:last-child {
      border-right: 0;
    }
    &.active {
      background: linear-gradient(
        to top,
        $townsfolk 0%,
        rgba(0, 0, 0, 0.5) 100%
      );
    }
  }
}
</style>
