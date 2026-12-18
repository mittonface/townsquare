<template>
  <Modal
    class="settings"
    :show="ui.modals.settings"
    @close="ui.toggleModal('settings')"
  >
    <!-- App Settings (#309): one tab at a time, the tab strip along the
         bottom; each tab is a list of rows in src/components/settings/. -->
    <h3 :id="titleId">App Settings</h3>
    <div class="app-settings" data-test="settings">
      <div
        :id="`${titleId}-panel`"
        class="panel"
        role="tabpanel"
        :aria-labelledby="`${titleId}-tab-${ui.settingsTab}`"
        :data-test="`settings-panel-${ui.settingsTab}`"
        tabindex="0"
      >
        <component :is="TAB_COMPONENTS[ui.settingsTab]" />
      </div>
      <div
        class="tabs"
        role="tablist"
        aria-label="Settings sections"
        @keydown="moveTab"
      >
        <button
          v-for="tab in TABS"
          :id="`${titleId}-tab-${tab.name}`"
          :key="tab.name"
          ref="tabButtons"
          type="button"
          role="tab"
          :class="{ active: ui.settingsTab === tab.name }"
          :data-test="`settings-tab-${tab.name}`"
          :aria-selected="ui.settingsTab === tab.name ? 'true' : 'false'"
          :aria-controls="`${titleId}-panel`"
          :tabindex="ui.settingsTab === tab.name ? 0 : -1"
          @click="ui.settingsTab = tab.name"
        >
          {{ tab.label }}
        </button>
      </div>
    </div>
  </Modal>
</template>

<script lang="ts">
import { defineComponent, markRaw } from "vue";
import { SETTINGS_TABS, useUiStore, type SettingsTab } from "../../stores/ui";
import Modal from "./Modal.vue";
import GeneralTab from "../settings/GeneralTab.vue";
import UserTab from "../settings/UserTab.vue";
import ChatTab from "../settings/ChatTab.vue";
import GameTab from "../settings/GameTab.vue";
import ShortcutsTab from "../settings/ShortcutsTab.vue";
import AdvancedTab from "../settings/AdvancedTab.vue";

const LABELS: Record<SettingsTab, string> = {
  general: "General",
  user: "User",
  chat: "Chat",
  game: "Game",
  shortcuts: "Shortcuts",
  advanced: "Advanced",
};
const TABS = SETTINGS_TABS.map((name) => ({ name, label: LABELS[name] }));
const TAB_COMPONENTS = markRaw({
  general: GeneralTab,
  user: UserTab,
  chat: ChatTab,
  game: GameTab,
  shortcuts: ShortcutsTab,
  advanced: AdvancedTab,
});

let nextId = 1;

export default defineComponent({
  components: { Modal },
  setup() {
    return {
      ui: useUiStore(),
      TABS,
      TAB_COMPONENTS,
      titleId: `app-settings-${nextId++}`,
    };
  },
  methods: {
    /** The tab list's keys: arrows move along it (wrapping), Home and End. */
    moveTab(event: KeyboardEvent) {
      const index = SETTINGS_TABS.indexOf(this.ui.settingsTab);
      const last = SETTINGS_TABS.length - 1;
      const next = {
        ArrowLeft: index === 0 ? last : index - 1,
        ArrowRight: index === last ? 0 : index + 1,
        Home: 0,
        End: last,
      }[event.key];
      if (next === undefined) return;
      event.preventDefault();
      this.ui.settingsTab = SETTINGS_TABS[next];
      const buttons = this.$refs.tabButtons as HTMLButtonElement[] | undefined;
      buttons?.[next]?.focus();
    },
  },
});
</script>

<style lang="scss">
@use "../settings/rows.scss";
</style>

<style scoped lang="scss">
@import "../../vars.scss";

h3 {
  margin: 0 40px 10px;
}

.app-settings {
  display: flex;
  flex-direction: column;
  width: min(640px, 85vw);
  text-align: left;
}

.panel {
  height: min(520px, calc(80vh - 120px));
  overflow-y: auto;
  padding: 4px 2px;
  border-top: 1px solid rgba(255, 255, 255, 0.15);
  &:focus-visible {
    outline: 2px solid white;
    outline-offset: -2px;
  }
}

.tabs {
  display: flex;
  flex-wrap: wrap;
  border-top: 1px solid rgba(255, 255, 255, 0.15);
  margin-top: 6px;
  padding-top: 6px;
  button {
    flex: 1 1 auto;
    padding: 4px 10px;
    border: 0;
    border-radius: 4px 4px 0 0;
    background: none;
    color: inherit;
    font: inherit;
    font-size: 110%;
    cursor: pointer;
    &:hover {
      color: red;
    }
    &:focus-visible {
      outline: 2px solid white;
      outline-offset: -2px;
    }
    &.active {
      background: linear-gradient(
        to bottom,
        #6c3cc9 0%,
        rgba(80, 30, 160, 0.6) 100%
      );
      color: white;
    }
  }
}
</style>
