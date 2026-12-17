<template>
  <div v-if="available" class="side-panel-root">
    <button
      type="button"
      ref="toggle"
      class="panel-toggle"
      data-test="panel-toggle"
      :class="{ open: ui.isPanelOpen, away: here !== null }"
      :aria-expanded="ui.isPanelOpen"
      :title="
        ui.isPanelOpen
          ? 'Hide voice and places'
          : 'Voice and places: ' + hereName
      "
      @click="ui.togglePanel()"
    >
      <font-awesome-icon icon="comments" />
      <span
        v-if="pending"
        class="badge"
        data-test="panel-badge"
        :title="pending + ' waiting for you'"
        >{{ pending }}</span
      >
    </button>

    <transition name="slide">
      <aside
        v-if="ui.isPanelOpen"
        class="side-panel"
        data-test="side-panel"
        aria-label="Voice and places"
        ref="panel"
        tabindex="-1"
      >
        <!-- one tab for now; text chat (#112) adds channels next to it -->
        <nav class="tabs" role="tablist">
          <button
            v-for="tab in tabs"
            :key="tab.id"
            type="button"
            role="tab"
            :aria-selected="tab.id === activeTab"
            :class="{ active: tab.id === activeTab }"
            :data-test="'panel-tab-' + tab.id"
            @click="activeTab = tab.id"
          >
            <font-awesome-icon :icon="tab.icon" />
            {{ tab.label }}
          </button>
          <button
            type="button"
            class="close"
            title="Close"
            data-test="panel-close"
            @click="close"
          >
            <font-awesome-icon icon="times" />
          </button>
        </nav>
        <div class="tab-body" role="tabpanel">
          <PlacesPanel v-if="activeTab === 'places'" />
        </div>
      </aside>
    </transition>
  </div>
</template>

<script>
// The side panel of a live game: a button in the bottom-right corner (with
// a badge for invites and join requests waiting for you) opens a drawer
// with tabs. "Places" (who is in the town square and in each private chat)
// is the only tab for now; text chat (#112) will add its own. It also tells
// you, in toasts, about new invites and join requests and about nightfall
// ending player-only chats, open or not.
import {
  endedAtNightfall,
  memberName,
  myInvites,
  myLocation,
  placeName,
  requestsToMyChat,
  useGame,
} from "../game";
import { useUiStore } from "../stores/ui";
import { dialog } from "../utils/dialog";
import PlacesPanel from "./PlacesPanel.vue";

const TOAST = { duration: 8000 };

export default {
  components: { PlacesPanel },
  setup() {
    const game = useGame();
    return { view: game.view, ui: useUiStore() };
  },
  data() {
    return {
      activeTab: "places",
      tabs: [{ id: "places", label: "Voice & places", icon: "comments" }],
    };
  },
  computed: {
    /** Conversations need two people who can talk: a live game. */
    available() {
      return (
        !!this.view.me &&
        this.view.members.filter((m) => m.kind !== "spectator").length >= 2
      );
    },
    here() {
      return myLocation(this.view);
    },
    hereName() {
      return placeName(this.view, this.here);
    },
    pending() {
      return myInvites(this.view).length + requestsToMyChat(this.view).length;
    },
  },
  watch: {
    // opening moves focus into the panel (its first tab)
    "ui.isPanelOpen"(open) {
      if (!open) return;
      this.$nextTick(() => {
        const panel = this.$refs.panel;
        (panel?.querySelector("[role=tab]") ?? panel)?.focus({
          preventScroll: true,
        });
      });
    },
    view(after, before) {
      if (!before || !this.available) return;
      this.announce(before, after);
    },
    available(on) {
      if (!on) {
        this.ui.chatPicker = null;
        this.ui.togglePanel(false);
      }
    },
  },
  mounted() {
    window.addEventListener("keydown", this.onKeydown);
  },
  beforeUnmount() {
    window.removeEventListener("keydown", this.onKeydown);
  },
  methods: {
    /** Escape closes the open panel (unless an in-app dialog takes it). */
    onKeydown(event) {
      if (event.key !== "Escape" || !this.ui.isPanelOpen) return;
      if (document.querySelector('[data-test="dialog"]')) return;
      this.close();
    },
    /** Close the panel (Escape, or its close button) and focus its button again. */
    close() {
      this.ui.togglePanel(false);
      this.$nextTick(() => this.$refs.toggle?.focus({ preventScroll: true }));
    },
    /** Toasts for what changed between two views. */
    announce(before, after) {
      const nightfall = endedAtNightfall(before, after);
      if (nightfall) {
        dialog.toast(
          nightfall.mine
            ? "Night falls: your private chat ended, and you're back in the town square. Only chats with a storyteller go on at night."
            : "Night falls: private chats without a storyteller ended, and everyone in them is back in the town square.",
          TOAST,
        );
      }
      const known = new Set(myInvites(before).map((i) => i.id));
      for (const invite of myInvites(after)) {
        if (known.has(invite.id)) continue;
        dialog.toast(
          `${memberName(after, invite.from)} invites you to a private chat`,
          TOAST,
        );
      }
      const asked = new Set(requestsToMyChat(before).map((r) => r.id));
      for (const request of requestsToMyChat(after)) {
        if (asked.has(request.id)) continue;
        dialog.toast(
          `${memberName(after, request.from)} asks to join your chat`,
          TOAST,
        );
      }
      // a move someone else made for us: an approved join request
      const was = myLocation(before);
      const now = myLocation(after);
      if (
        now !== null &&
        now !== was &&
        before.conversations.joinRequests.some(
          (r) => r.conversation === now && r.from === after.me?.id,
        )
      ) {
        dialog.toast(`You joined ${placeName(after, now)}`, TOAST);
      }
    },
  },
};
</script>

<style scoped lang="scss">
@import "../vars.scss";

// covers the app (everything is position: relative), letting clicks through
.side-panel-root {
  position: absolute;
  inset: 0;
  z-index: 65;
  pointer-events: none;

  > * {
    pointer-events: auto;
  }
}

.panel-toggle {
  position: absolute;
  right: 10px;
  bottom: 72px;
  z-index: 60;
  width: 36px;
  height: 36px;
  border-radius: 50%;
  border: 3px solid black;
  background: rgba(0, 0, 0, 0.5);
  color: white;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  cursor: pointer;
  font-size: 16px;
  padding: 0;
  filter: drop-shadow(0 4px 6px rgba(0, 0, 0, 0.5));
  transition: color 200ms;

  &:hover,
  &.open {
    color: red;
  }
  // you're in a private chat
  &.away {
    background: rgba(31, 101, 255, 0.7);
  }

  .badge {
    position: absolute;
    top: -8px;
    right: -8px;
    min-width: 18px;
    height: 18px;
    padding: 0 4px;
    border-radius: 9px;
    background: $demon;
    color: white;
    font-size: 11px;
    line-height: 18px;
    font-weight: bold;
  }
}

// A drawer at the right edge, in the space beside the circle; on a phone
// held upright, a sheet in the space below it. Either way it stays off the
// grimoire where there is room, and is closed until you open it.
.side-panel {
  position: absolute;
  z-index: 70;
  top: 60px;
  right: 54px;
  bottom: 72px; // above the voice controls (VoiceControls.vue)
  width: $panel-width;
  display: flex;
  flex-direction: column;
  background: rgba(0, 0, 0, 0.9);
  border: 3px solid black;
  border-radius: 10px;
  box-shadow: 0 0 10px black;
  font-size: 80%;
  overflow: hidden;

  @media (orientation: portrait) {
    top: auto;
    left: 10px;
    right: 54px;
    bottom: 72px;
    width: auto;
    height: $panel-height;
  }
}

.side-panel:focus {
  outline: none;
}

.tabs {
  display: flex;
  align-items: stretch;
  border-bottom: 1px solid rgba(255, 255, 255, 0.2);

  button {
    background: none;
    border: none;
    color: white;
    font: inherit;
    padding: 6px 10px;
    cursor: pointer;
    opacity: 0.6;
    &.active,
    &:hover {
      opacity: 1;
    }
    &.active {
      border-bottom: 2px solid $townsfolk;
    }
  }
  .close {
    margin-left: auto;
  }
}

.tab-body {
  flex: 1;
  overflow-y: auto;
  padding: 6px 10px 10px;
}

.slide-enter-active,
.slide-leave-active {
  transition:
    transform 200ms,
    opacity 200ms;
}
.slide-enter-from,
.slide-leave-to {
  transform: translateX(20px);
  opacity: 0;
}
</style>
