<template>
  <div class="left-dock" :class="{ narrow: layout.narrow }">
    <!-- a sandbox game's storyteller seeing a bot's view (#248) -->
    <ViewAsBanner />
    <!-- the tabs down the left edge: one docked panel at a time -->
    <nav
      v-if="tabs.length"
      class="edge-tabs left"
      data-test="edge-tabs"
      aria-label="Panels"
    >
      <button
        v-for="panel in tabs"
        :key="panel"
        type="button"
        :ref="(el) => (tabRefs[panel] = el)"
        class="edge-tab"
        :data-test="TAB_TEST[panel]"
        :data-panel="panel"
        :class="{
          open: isOpen(panel),
          floating: isFloating(panel),
          away: panel === 'voice' && here !== null,
        }"
        :aria-expanded="isOpen(panel)"
        :aria-controls="isOpen(panel) ? panelId(panel) : undefined"
        :title="tabTitle(panel)"
        @click="toggle(panel)"
      >
        <font-awesome-icon :icon="LEFT_ICONS[panel]" />
        <span class="label">{{ LEFT_TITLES[panel] }}</span>
        <span
          v-if="panel === 'voice' && pending"
          class="badge"
          data-test="panel-badge"
          :title="pending + ' waiting for you'"
          >{{ pending }}</span
        >
        <span
          v-if="panel === 'text' && unread"
          class="badge"
          data-test="chat-badge"
          :title="unread + ' unread'"
          >{{ unread }}</span
        >
      </button>
    </nav>

    <!-- the storytellers' cameras in the top-left corner, the docked panel
         below them -->
    <div class="left-column">
      <StorytellerBar />
      <aside
        v-if="docked"
        ref="frame"
        :id="panelId(docked)"
        class="dock-frame left-frame"
        data-test="left-panel"
        :data-panel="docked"
        :aria-label="panelTitle(docked)"
        tabindex="-1"
        @keydown.esc="escape"
      >
        <header class="frame-bar">
          <h2 class="frame-title">{{ panelTitle(docked) }}</h2>
          <button
            v-if="!layout.narrow"
            type="button"
            class="frame-button"
            data-test="panel-popout"
            :title="'Pop ' + panelTitle(docked) + ' out into a window'"
            :aria-label="'Pop ' + panelTitle(docked) + ' out into a window'"
            @click="popOut(docked)"
          >
            <font-awesome-icon icon="up-right-from-square" />
          </button>
          <button
            type="button"
            class="frame-button"
            data-test="panel-close"
            :title="'Close ' + panelTitle(docked)"
            :aria-label="'Close ' + panelTitle(docked)"
            @click="close"
          >
            <font-awesome-icon icon="xmark" />
          </button>
        </header>
        <component
          :is="CONTENT[docked]"
          ref="content"
          class="frame-content"
          :class="docked"
        />
      </aside>
    </div>

    <FloatingWindow
      v-for="(panel, index) in floating"
      :key="panel"
      :ref="(el) => (windowRefs[panel] = el)"
      :id="panelId(panel)"
      :panel="panel"
      :title="panelTitle(panel)"
      :rect="rectOf(panel)"
      :viewport="layout.viewport"
      :z-index="80 + index"
      @focus="layout.bringToFront(panel)"
      @move="layout.placeWindow(panel, $event)"
      @dock="dock(panel)"
      @close="closeFloating(panel)"
    >
      <template #icon>
        <font-awesome-icon :icon="LEFT_ICONS[panel]" />
      </template>
      <component
        :is="CONTENT[panel]"
        :ref="(el) => (contentRefs[panel] = el)"
        class="frame-content"
        :class="panel"
      />
    </FloatingWindow>
  </div>
</template>

<script>
// The left edge (#148): tabs for VOICE (the Chats panel, #125), TEXT (the
// text chat, #112), NPCS, BLUFFS and, in a sandbox game, BOTS (#248). A tab docks its panel beside the tabs
// (one at a time, below the storytellers' cameras); a docked panel can pop
// out into a floating window (FloatingWindow.vue), and several can float.
// On a narrow screen the docked panel is a bottom sheet and nothing floats.
// The layout store keeps all of it per browser.
import { markRaw, reactive } from "vue";
import {
  chatPanelThreads,
  lastReadKey,
  myInvites,
  myLocation,
  placeName,
  requestsToMyChat,
  useGame,
  isStoryteller,
} from "../../game";
import { useLayoutStore } from "../../stores/layout";
import { useUiStore } from "../../stores/ui";
import {
  clampRect,
  dockedLeft,
  floatingShown,
  defaultRect,
} from "../../utils/layout";
import PlacesPanel from "../PlacesPanel.vue";
import TextChatPanel from "../TextChatPanel.vue";
import StorytellerBar from "../StorytellerBar.vue";
import FloatingWindow from "./FloatingWindow.vue";
import NpcsPanel from "./NpcsPanel.vue";
import BluffsPanel from "./BluffsPanel.vue";
import BotsPanel from "./BotsPanel.vue";
import ViewAsBanner from "./ViewAsBanner.vue";
import { LEFT_ICONS, LEFT_TITLES, usePanelTabs } from "./tabs";

const CONTENT = markRaw({
  voice: PlacesPanel,
  text: TextChatPanel,
  npcs: NpcsPanel,
  bluffs: BluffsPanel,
  bots: BotsPanel,
});

/** The tabs' data-test names (the voice and chat ones predate #148). */
const TAB_TEST = {
  voice: "panel-toggle",
  text: "chat-toggle",
  npcs: "npcs-toggle",
  bluffs: "bluffs-toggle",
  bots: "bots-toggle",
};

export default {
  components: { FloatingWindow, StorytellerBar, ViewAsBanner },
  setup() {
    const game = useGame();
    const { left } = usePanelTabs();
    return {
      view: game.view,
      ui: useUiStore(),
      layout: useLayoutStore(),
      tabs: left,
      CONTENT,
      TAB_TEST,
      LEFT_ICONS,
      LEFT_TITLES,
      tabRefs: reactive({}),
      windowRefs: reactive({}),
      contentRefs: {},
    };
  },
  computed: {
    docked() {
      return dockedLeft(this.layout.state, this.tabs, this.layout.narrow);
    },
    floating() {
      return floatingShown(this.layout.state, this.tabs, this.layout.narrow);
    },
    here() {
      return myLocation(this.view);
    },
    pending() {
      return myInvites(this.view).length + requestsToMyChat(this.view).length;
    },
    /** Unread text messages, across the threads the viewer has. */
    unread() {
      if (!this.tabs.includes("text")) return 0;
      return chatPanelThreads(
        this.view,
        this.ui.chatLastRead,
        this.ui.chatThread,
      ).reduce((sum, t) => sum + t.unread, 0);
    },
    textAvailable() {
      return this.tabs.includes("text");
    },
  },
  watch: {
    // the text chat goes with the game; whether it's open stays for the next
    textAvailable(on) {
      if (!on) this.ui.chatThread = null;
    },
    // a new game starts its threads over: forget the last game's positions
    "view.gameNumber"(number) {
      const lastRead = this.ui.chatLastRead;
      for (const key of Object.keys(lastRead)) {
        if (!key.startsWith(lastReadKey(number, ""))) delete lastRead[key];
      }
    },
  },
  methods: {
    panelId(panel) {
      return `panel-${panel}`;
    },
    panelTitle(panel) {
      switch (panel) {
        case "voice":
          return "Voice chats";
        case "text":
          return "Text chat";
        case "npcs":
          return "NPCs";
        case "bluffs":
          return isStoryteller(this.view) ? "Demon Bluffs" : "Other Characters";
        case "bots":
          return "Bots (sandbox)";
      }
      return "";
    },
    tabTitle(panel) {
      if (panel === "voice" && !this.isOpen(panel)) {
        return `Chats: you are in ${placeName(this.view, this.here)}`;
      }
      return (this.isOpen(panel) ? "Hide " : "") + this.panelTitle(panel);
    },
    isFloating(panel) {
      return this.floating.includes(panel);
    },
    isOpen(panel) {
      return this.docked === panel || this.isFloating(panel);
    },
    rectOf(panel) {
      const rect =
        this.layout.state.rects[panel] ?? defaultRect(this.layout.viewport);
      return clampRect(rect, this.layout.viewport);
    },
    /** A tab: dock or close its panel, or bring its window forward. */
    toggle(panel) {
      const wasOpen = this.docked === panel;
      this.layout.toggleLeft(panel);
      if (!wasOpen) this.focusPanel(panel);
    },
    /** Focus a panel that just opened: its composer, or the panel. */
    focusPanel(panel) {
      this.$nextTick(() => {
        if (this.isFloating(panel)) {
          const content = this.contentRefs[panel];
          if (content?.focus) content.focus();
          else this.windowRefs[panel]?.$el?.querySelector?.("header")?.focus();
          return;
        }
        // the panel's component, which may have a focus() method
        const content = /** @type {{ focus?: () => void } | undefined} */ (
          this.$refs.content
        );
        const frame = /** @type {HTMLElement | undefined} */ (this.$refs.frame);
        if (typeof content?.focus === "function") content.focus();
        else frame?.focus({ preventScroll: true });
      });
    },
    close() {
      const panel = this.docked;
      this.layout.closeLeft();
      if (!panel) return;
      this.$nextTick(() =>
        this.tabRefs[panel]?.focus?.({ preventScroll: true }),
      );
    },
    /** Escape closes the docked panel, unless a dialog or invite mode takes it. */
    escape() {
      if (this.ui.isInviting) return;
      if (document.querySelector('[data-test="dialog"]')) return;
      this.close();
    },
    popOut(panel) {
      this.layout.popOut(panel);
      this.$nextTick(() =>
        this.windowRefs[panel]?.$el?.querySelector?.("header")?.focus(),
      );
    },
    dock(panel) {
      this.layout.dock(panel);
      this.focusPanel(panel);
    },
    closeFloating(panel) {
      this.layout.closeFloating(panel);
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

// covers the app (everything is position: relative), letting clicks through
.left-dock {
  position: absolute;
  inset: 0;
  z-index: 65;
  pointer-events: none;
}

.left-column {
  position: absolute;
  top: 10px;
  bottom: 10px;
  left: $edge-tab-width + 6px;
  width: $panel-width;
  display: flex;
  flex-direction: column;
  gap: 8px;
  pointer-events: none;
}

.left-frame {
  flex: 1;
  min-height: 0;
}

.narrow .left-frame {
  position: fixed;
  left: $edge-tab-width + 4px;
  right: $edge-tab-width + 4px;
  bottom: 10px;
  width: auto;
  height: $panel-height;
  flex: none;
}

.frame-content {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  &.voice {
    padding: 8px 10px 10px;
  }
  &.text {
    overflow: hidden;
  }
}
</style>
