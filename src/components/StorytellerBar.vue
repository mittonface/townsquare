<template>
  <div
    v-if="shown"
    class="storyteller-bar"
    data-test="storyteller-bar"
    :class="{ inviting: ui.isInviting }"
  >
    <VideoTile
      v-for="st in storytellers"
      :key="st.id"
      class="storyteller-tile"
      data-test="storyteller-tile"
      :identity="st.id"
      :name="st.name || 'Storyteller'"
      :speaking="speaking.has(st.id)"
      :mic-muted="isMicMuted(st.id)"
      :mirror="st.id === view.me?.id"
    >
      <template #placeholder>
        <font-awesome-icon icon="book-open" />
      </template>
      <!-- Invite mode (#132): ask this storyteller for a private chat, day
           or night, like the bubbles over the players' tokens -->
      <div
        v-if="ui.isInviting && canInvite(st.id)"
        class="invite-overlay"
        data-test="storyteller-invite"
        data-invite-keep
      >
        <button
          type="button"
          class="invite-action"
          data-test="storyteller-invite-voice"
          :title="
            'Invite ' +
            (st.name || 'the storyteller') +
            ' to a private voice chat'
          "
          :aria-label="
            'Invite ' +
            (st.name || 'the storyteller') +
            ' to a private voice chat'
          "
          @click.stop="invite(st)"
        >
          <font-awesome-icon icon="comments" />
        </button>
      </div>
    </VideoTile>
  </div>
</template>

<script>
// The storytellers' cameras (#129), in a bar at the side: they have no token
// to put a card by. Always there in a live game, with a placeholder while a
// camera is off, because in invite mode it also carries the bubble to invite
// that storyteller (#132), which players may do day and night.
import VideoTile from "./VideoTile.vue";
import {
  invitable,
  sendOrToast,
  useGame,
  useSession,
  voiceInviteCommand,
} from "../game";
import { useVoice } from "../game/voice";
import { useUiStore } from "../stores/ui";

export default {
  components: { VideoTile },
  setup() {
    const game = useGame();
    const voice = useVoice();
    return {
      view: game.view,
      session: useSession(),
      ui: useUiStore(),
      speaking: voice.speaking,
      voiceState: voice.state,
      send: (command) => sendOrToast(game, command),
    };
  },
  computed: {
    storytellers() {
      return this.view.members.filter((m) => m.kind === "storyteller");
    },
    /** A live game with storytellers (the offline grimoire has none to show). */
    shown() {
      return (
        this.session.state.value.mode === "remote" &&
        this.storytellers.length > 0
      );
    },
    invitableIds() {
      return new Set(invitable(this.view).map((m) => m.id));
    },
  },
  methods: {
    canInvite(id) {
      return this.invitableIds.has(id);
    },
    isMicMuted(id) {
      if (id === this.view.me?.id) return this.voiceState.muted;
      return this.voiceState.mutedMics.includes(id);
    },
    async invite(st) {
      const ok = await this.send(voiceInviteCommand(this.view, st.id));
      if (ok) {
        this.$dialog.toast(
          `Invited ${st.name || "the storyteller"} to a private chat`,
        );
      }
    },
  },
};
</script>

<style scoped lang="scss">
@import "../vars.scss";

// down the right edge, under the top-right controls, clear of the circle
.storyteller-bar {
  position: absolute;
  top: 56px;
  right: 10px;
  z-index: 40;
  display: flex;
  flex-direction: column;
  gap: 8px;
  pointer-events: none;
}

// The text chat panel (TextChatPanel.vue) takes the right edge from 60px
// down when it's open beside the circle: the tiles move to its left, into
// the gutter the app keeps for it (#app.chat-open's padding), where the
// round circle leaves the corner free. On a phone held upright the panel
// is a sheet at the bottom, so they stay at the edge.
@media (orientation: landscape) {
  :global(#app.chat-open .storyteller-bar) {
    right: calc(#{$panel-width} + 22px);
    top: 60px;
  }
  :global(#app.chat-open .storyteller-tile) {
    width: clamp(72px, 9vmin, 120px);
  }
}

.storyteller-tile {
  width: clamp(80px, 11vmin, 150px);
  font-size: clamp(9px, 1.2vmin, 13px);
  pointer-events: auto;
}

.invite-overlay {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  background: rgba(0, 0, 0, 0.35);
}

.invite-action {
  border: 2px solid white;
  border-radius: 50%;
  width: 2.4em;
  height: 2.4em;
  font-size: 1.2em;
  background: rgba(0, 0, 0, 0.7);
  color: white;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 200ms;

  &:hover,
  &:focus-visible {
    background: $townsfolk;
  }
}
</style>
