<template>
  <div v-if="available" class="side-panel-root">
    <!-- the tab at the left edge: VOICE, with a mic -->
    <button
      type="button"
      ref="toggle"
      class="panel-toggle"
      data-test="panel-toggle"
      :class="{ open: ui.isPanelOpen, away: here !== null }"
      :aria-expanded="ui.isPanelOpen"
      :title="ui.isPanelOpen ? 'Hide chats' : 'Chats: you are in ' + hereName"
      @click="ui.togglePanel()"
    >
      <font-awesome-icon icon="microphone" />
      <span class="label">Voice</span>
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
        aria-label="Chats"
        ref="panel"
        tabindex="-1"
      >
        <button
          type="button"
          class="close"
          title="Close"
          aria-label="Close"
          data-test="panel-close"
          @click="close"
        >
          <font-awesome-icon icon="times" />
        </button>
        <div class="tab-body">
          <PlacesPanel />
        </div>
      </aside>
    </transition>
  </div>
</template>

<script>
// The Chats panel of a live game (#125): a "Voice" tab at the left edge
// (with a badge for invites and join requests waiting for you) opens a
// drawer listing the private chats and the public rooms (PlacesPanel.vue).
// It also tells you, in toasts, about new invites and join requests and
// about nightfall ending player-only chats and closing the rooms, open or
// not.
import {
  endedAtNightfall,
  memberName,
  myInvites,
  myLocation,
  placeName,
  requestsToMyChat,
  roomClosedAtNightfall,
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
    // opening moves focus into the panel
    "ui.isPanelOpen"(open) {
      if (!open) return;
      this.$nextTick(() => {
        this.$refs.panel?.focus({ preventScroll: true });
      });
    },
    view(after, before) {
      if (!before || !this.available) return;
      this.announce(before, after);
    },
    available(on) {
      if (!on) {
        this.ui.isInviting = false;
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
    /**
     * Escape closes the open panel (unless an in-app dialog takes it, or
     * invite mode does: App.vue ends that first).
     */
    onKeydown(event) {
      if (event.key !== "Escape" || !this.ui.isPanelOpen) return;
      if (this.ui.isInviting) return;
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
      if (roomClosedAtNightfall(before, after)) {
        dialog.toast(
          "Night falls: the public rooms close, and you're back in the town square.",
          TOAST,
        );
      }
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

// a tab at the left edge, below the town info: VOICE with a mic, written
// downwards
.panel-toggle {
  position: absolute;
  left: 0;
  top: 50%;
  transform: translateY(-50%);
  z-index: 60;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 10px 5px;
  border: 3px solid black;
  border-left: 0;
  border-radius: 0 10px 10px 0;
  background: rgba(0, 0, 0, 0.7);
  color: white;
  cursor: pointer;
  font-size: 14px;
  filter: drop-shadow(0 4px 6px rgba(0, 0, 0, 0.5));
  transition: color 200ms;

  .label {
    writing-mode: vertical-rl;
    text-transform: uppercase;
    letter-spacing: 2px;
    font-size: 11px;
    font-weight: bold;
  }

  &:hover {
    color: red;
  }
  // you're in a private chat or a public room
  &.away {
    background: rgba(31, 101, 255, 0.7);
  }
  // beside the open panel
  &.open {
    left: calc(#{$panel-width} + 10px);
    @media (orientation: portrait) {
      left: 0;
    }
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

// A drawer at the left edge, in the space beside the circle; on a phone
// held upright, a sheet in the space below it. Either way it stays off the
// grimoire where there is room, and is closed until you open it.
.side-panel {
  position: absolute;
  z-index: 70;
  top: 60px;
  left: 10px;
  bottom: 72px;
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
    left: 34px;
    right: 10px;
    bottom: 72px;
    width: auto;
    height: $panel-height;
  }

  .close {
    position: absolute;
    top: 4px;
    right: 6px;
    background: none;
    border: none;
    color: white;
    cursor: pointer;
    opacity: 0.6;
    font-size: 120%;
    &:hover {
      opacity: 1;
    }
  }
}

.side-panel:focus {
  outline: none;
}

.tab-body {
  flex: 1;
  overflow-y: auto;
  padding: 8px 10px 10px;
}

.slide-enter-active,
.slide-leave-active {
  transition:
    transform 200ms,
    opacity 200ms;
}
.slide-enter-from,
.slide-leave-to {
  transform: translateX(-20px);
  opacity: 0;
}
</style>
