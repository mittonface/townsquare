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
      :pronouns="st.pronouns ?? ''"
      :speaking="speaking.has(st.id)"
      :mic-muted="isMicMuted(st.id)"
      :mirror="st.id === view.me?.id"
      :data-hand="hands.has(st.id) ? 'up' : 'down'"
    >
      <template #placeholder>
        <AvatarImage :avatar="st.avatar" :name="st.name || 'Storyteller'" />
      </template>
      <!-- How loud they play for you (#306); not your own tile -->
      <VoiceVolumeButton
        v-if="voiceAvailable && st.id !== view.me?.id"
        :identity="st.id"
        :name="st.name || 'Storyteller'"
      />
      <!-- Their raised hand (#277), as on a seat card: everyone sees it -->
      <font-awesome-icon
        v-if="hands.has(st.id)"
        icon="hand"
        class="hand"
        data-test="storyteller-hand"
        role="img"
        :aria-hidden="false"
        :aria-label="`${st.name || 'The storyteller'} raised their hand`"
        :title="`${st.name || 'The storyteller'} raised their hand`"
      />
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
// that storyteller (#132), which players may do day and night. A storyteller's
// raised hand (#277) shows on their tile.
import VideoTile from "./VideoTile.vue";
import VoiceVolumeButton from "./VoiceVolumeButton.vue";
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
  components: { AvatarImage, VideoTile, VoiceVolumeButton },
  setup() {
    const game = useGame();
    const voice = useVoice();
    return {
      view: game.view,
      session: useSession(),
      ui: useUiStore(),
      speaking: voice.speaking,
      voiceState: voice.state,
      voiceAvailable: voice.available,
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
    /** The storytellers with their hand up (#277). */
    hands() {
      return new Set(this.view.public.storytellerHands);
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

// a raised hand (#277), drawn like a seat card's (Player.vue): the gradient
// hand with a white outline (thicker: a tile is smaller than a card), tipped
// over the corner of the picture
.hand {
  position: absolute;
  top: 4%;
  right: 4%;
  width: 40%;
  height: 40%;
  z-index: 2;
  pointer-events: none;
  filter: drop-shadow(0 0 3px black);
  transform: rotateZ(45deg);
  animation: raise-hand 500ms;

  :deep(*) {
    stroke-width: 24px;
    stroke: white;
    fill: url(#default);
  }
}

@keyframes raise-hand {
  from {
    opacity: 0;
    transform: rotateZ(0deg) translateY(35%);
  }
}

@media (prefers-reduced-motion: reduce) {
  .hand {
    animation: none;
  }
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
