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
        <AvatarImage :avatar="st.avatar" :name="st.name || 'Storyteller'" />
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
// The storytellers' cameras (#129), in the top-left corner (#148): they have
// no token to put a card by. Always there in a live game, with a placeholder while a
// camera is off, because in invite mode it also carries the bubble to invite
// that storyteller (#132), which players may do day and night.
import VideoTile from "./VideoTile.vue";
import AvatarImage from "./AvatarImage.vue";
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
  components: { AvatarImage, VideoTile },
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

// the top-left corner (#148), at the top of LeftDock.vue's column, above a
// docked panel; several storytellers stack
.storyteller-bar {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
  flex-shrink: 0;
  pointer-events: none;
}

.storyteller-tile {
  width: clamp(100px, 15vmin, 180px);
  max-width: 100%;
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
