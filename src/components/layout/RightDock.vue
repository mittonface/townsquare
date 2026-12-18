<template>
  <div class="right-dock" :class="{ narrow: layout.narrow }">
    <nav
      v-if="tabs.length"
      class="edge-tabs right"
      data-test="edge-tabs"
      aria-label="Script"
    >
      <button
        v-for="panel in tabs"
        :key="panel"
        type="button"
        :ref="(el) => (tabRefs[panel] = el)"
        class="edge-tab"
        data-test="right-tab"
        :data-panel="panel"
        :class="{ open: open === panel }"
        :aria-expanded="open === panel"
        :aria-controls="open === panel ? 'panel-' + panel : undefined"
        :title="tabLabel(panel)"
        :aria-label="tabLabel(panel)"
        @click="toggle(panel)"
      >
        <font-awesome-icon :icon="ICONS[panel]" />
        <span class="label">{{ RIGHT_TITLES[panel] }}</span>
      </button>
    </nav>

    <aside
      v-if="open"
      ref="frame"
      :id="'panel-' + open"
      class="dock-frame right-frame parchment"
      data-test="right-panel"
      :data-panel="open"
      :aria-label="RIGHT_TITLES[open]"
      tabindex="-1"
      @keydown.esc="close"
    >
      <header class="frame-bar">
        <h2 class="frame-title">{{ RIGHT_TITLES[open] }}</h2>
        <button
          type="button"
          class="frame-button"
          data-test="panel-mode"
          :aria-pressed="expanded"
          :title="expanded ? 'Show names only' : 'Show the full text'"
          :aria-label="expanded ? 'Show names only' : 'Show the full text'"
          @click="layout.toggleExpanded(open)"
        >
          <font-awesome-icon
            :icon="
              expanded
                ? 'down-left-and-up-right-to-center'
                : 'up-right-and-down-left-from-center'
            "
          />
        </button>
        <button
          type="button"
          class="frame-button"
          data-test="right-panel-close"
          :title="'Close ' + RIGHT_TITLES[open]"
          :aria-label="'Close ' + RIGHT_TITLES[open]"
          @click="close"
        >
          <font-awesome-icon icon="xmark" />
        </button>
      </header>
      <div class="frame-content">
        <CharactersPanel v-if="open === 'characters'" :expanded="expanded" />
        <NightOrderPanel
          v-else
          :night="open === 'firstNight' ? 'first' : 'other'"
          :expanded="expanded"
        />
      </div>
    </aside>
  </div>
</template>

<script>
// The right edge (#148): CHARACTERS, and for storytellers (or players who
// turn on the setting) FIRST NIGHT and OTHER NIGHTS. Each opens a parchment
// panel beside the tabs, compact or expanded; these panels don't float.
import { reactive } from "vue";
import { useLayoutStore } from "../../stores/layout";
import { openRight } from "../../utils/layout";
import CharactersPanel from "./CharactersPanel.vue";
import NightOrderPanel from "./NightOrderPanel.vue";
import { RIGHT_TITLES, usePanelTabs } from "./tabs";

const ICONS = {
  characters: "address-card",
  firstNight: "cloud-moon",
  otherNights: "moon",
};

export default {
  components: { CharactersPanel, NightOrderPanel },
  setup() {
    const { right } = usePanelTabs();
    return {
      layout: useLayoutStore(),
      tabs: right,
      ICONS,
      RIGHT_TITLES,
      tabRefs: reactive({}),
    };
  },
  computed: {
    open() {
      return openRight(this.layout.state, this.tabs);
    },
    expanded() {
      return !!this.open && this.layout.state.expanded[this.open];
    },
  },
  methods: {
    /** What the next click on this tab does (#280). */
    tabLabel(panel) {
      const title = RIGHT_TITLES[panel];
      if (this.open !== panel) return title;
      return this.layout.state.expanded[panel]
        ? "Hide " + title
        : "Show the full text of " + title;
    },
    toggle(panel) {
      const opening = this.open !== panel;
      this.layout.cycleRight(panel);
      if (opening) {
        this.$nextTick(() =>
          /** @type {HTMLElement | undefined} */ (this.$refs.frame)?.focus({
            preventScroll: true,
          }),
        );
      }
    },
    close() {
      const panel = this.open;
      this.layout.closeRight();
      if (!panel) return;
      this.$nextTick(() =>
        this.tabRefs[panel]?.focus?.({ preventScroll: true }),
      );
    },
  },
};
</script>

<style scoped lang="scss">
@import "../../vars.scss";
@import "./edge.scss";

.right-dock {
  position: absolute;
  inset: 0;
  z-index: 64;
  pointer-events: none;
}

.right-frame {
  position: absolute;
  top: 60px;
  bottom: 130px;
  right: $edge-tab-width + 6px;
  width: $panel-width;
}

.narrow .right-frame {
  position: fixed;
  top: auto;
  left: $edge-tab-width + 4px;
  right: $edge-tab-width + 4px;
  bottom: 10px;
  width: auto;
  height: $panel-height;
}

// parchment: warm paper, darker at the edges, with ink-coloured text
.parchment {
  text-align: left;
  color: #2b1d0e;
  border-color: #3b2a17;
  background: radial-gradient(
      ellipse at center,
      rgba(255, 250, 235, 0.6) 0%,
      rgba(255, 250, 235, 0) 70%
    ),
    radial-gradient(
      ellipse at top left,
      rgba(120, 80, 30, 0.25),
      transparent 40%
    ),
    radial-gradient(
      ellipse at bottom right,
      rgba(120, 80, 30, 0.3),
      transparent 45%
    ),
    linear-gradient(#efe0bb, #e2cc98);
  box-shadow:
    inset 0 0 25px rgba(90, 55, 15, 0.45),
    0 0 10px black;

  .frame-bar {
    border-bottom-color: rgba(43, 29, 14, 0.3);
  }
  .frame-button:hover,
  .frame-button:focus-visible {
    color: $demon;
  }
}

.frame-content {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}
</style>
