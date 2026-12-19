<template>
  <transition name="focus-dim">
    <div v-if="people.length" class="focus-dim" data-test="focus-dim"></div>
  </transition>
  <div
    v-if="people.length"
    class="focus-view"
    :class="[kind, 'count-' + people.length]"
    data-test="focus-view"
    :data-place="kind"
  >
    <transition-group
      :css="false"
      @before-enter="beforeEnter"
      @enter="enter"
      @leave="leave"
    >
      <div
        v-for="person in people"
        :key="person.id"
        class="focus-person"
        data-test="focus-person"
        :data-member="person.id"
      >
        <VideoTile
          class="focus-tile"
          :identity="person.id"
          :name="person.name"
          :pronouns="person.pronouns"
          :speaking="speaking.has(person.id)"
          :mic-muted="isMicMuted(person.id)"
          :mirror="person.id === view.me?.id"
        >
          <template #placeholder>
            <span class="initial">{{ initial(person.name) }}</span>
          </template>
          <!-- how loud they play for you (#306); not your own tile -->
          <VoiceVolumeButton
            v-if="person.id !== view.me?.id"
            class="focus-volume"
            :identity="person.id"
            :name="person.name"
          />
        </VideoTile>
        <Token
          v-if="person.role"
          class="corner-token"
          :role="person.role"
          :alignment-index="person.alignment"
        />
      </div>
    </transition-group>
  </div>
</template>

<script>
// The focus view (#129): in a private chat the cameras of the people in it
// (yours included) come to the centre, large, side by side, while the town
// square stays visible, dimmed, behind; in a public room up to six people
// are shown as a grid (the rest stay on their cards by the tokens). Each
// tile grows out of the person's token on the way in and shrinks back to it
// on the way out. Shown only in a live game with voice; someone alone in a
// chat or room sees just their own tile (#188).
import VideoTile from "./VideoTile.vue";
import VoiceVolumeButton from "./VoiceVolumeButton.vue";
import Token from "./Token.vue";
import { myLocation, places, seatToken, useGame } from "../game";
import { useVoice } from "../game/voice";

/** Most people a public room shows large (the plan's "about 6"). */
export const ROOM_GRID_MAX = 6;
const MOVE_MS = 450;

export default {
  components: { VideoTile, VoiceVolumeButton, Token },
  setup() {
    const game = useGame();
    const voice = useVoice();
    return {
      view: game.view,
      available: voice.available,
      speaking: voice.speaking,
      voiceState: voice.state,
      setFocused: voice.setFocused,
    };
  },
  computed: {
    place() {
      const here = myLocation(this.view);
      if (here === null) return null;
      return places(this.view).find((p) => p.id === here) ?? null;
    },
    kind() {
      return this.place?.kind ?? "square";
    },
    /** Who is shown large: you first, then the others there. */
    people() {
      if (!this.available || !this.place || !this.view.me) return [];
      const members = this.place.members;
      if (!members.length) return [];
      const me = this.view.me.id;
      const ordered = [
        ...members.filter((m) => m.id === me),
        ...members.filter((m) => m.id !== me),
      ];
      const shown =
        this.kind === "room" ? ordered.slice(0, ROOM_GRID_MAX) : ordered;
      return shown.map((m) => {
        const seat = this.seatOf(m.id);
        const token = seat ? seatToken(this.view, seat) : null;
        return {
          id: m.id,
          name: m.name,
          pronouns: m.pronouns ?? "",
          role: token?.role?.id ? token.role : null,
          alignment: token?.alignment ?? 0,
        };
      });
    },
  },
  watch: {
    // the people shown large take their camera's high layer
    people: {
      handler(people) {
        this.setFocused(people.map((p) => p.id));
      },
      immediate: true,
    },
  },
  beforeUnmount() {
    this.setFocused([]);
  },
  methods: {
    seatOf(member) {
      return this.view.public.seats.find(
        (s) => this.view.public.seatsById[s].occupant === member,
      );
    },
    isMicMuted(id) {
      if (id === this.view.me?.id) return this.voiceState.muted;
      return this.voiceState.mutedMics.includes(id);
    },
    initial(name) {
      return (name || "?").trim().charAt(0).toUpperCase();
    },
    /** Where this person's token is on screen (null: no seat, e.g. a storyteller). */
    origin(el) {
      const id = el.dataset.member;
      const from =
        document.querySelector(`.player[data-member="${CSS.escape(id)}"]`) ??
        document.querySelector(
          `[data-test="storyteller-tile"][data-identity="${CSS.escape(id)}"]`,
        );
      return from?.getBoundingClientRect() ?? null;
    },
    /** The transform that puts `el` over `rect`. */
    over(el, rect) {
      const to = el.getBoundingClientRect();
      if (!rect || !to.width) return "scale(0.3)";
      const dx = rect.left + rect.width / 2 - (to.left + to.width / 2);
      const dy = rect.top + rect.height / 2 - (to.top + to.height / 2);
      const s = Math.max(0.1, rect.width / to.width);
      return `translate(${dx}px, ${dy}px) scale(${s})`;
    },
    animate(el, frames, done) {
      if (typeof el.animate !== "function" || reducedMotion()) {
        done();
        return;
      }
      const run = el.animate(frames, {
        duration: MOVE_MS,
        easing: "cubic-bezier(0.2, 0.8, 0.2, 1)",
      });
      run.onfinish = done;
      run.oncancel = done;
    },
    beforeEnter(el) {
      el.style.opacity = "0";
    },
    // grow out of the token to the centre
    enter(el, done) {
      const from = this.over(el, this.origin(el));
      el.style.opacity = "";
      this.animate(
        el,
        [
          { transform: from, opacity: 0.4 },
          { transform: "none", opacity: 1 },
        ],
        done,
      );
    },
    // and back to it
    leave(el, done) {
      const rect = el.getBoundingClientRect();
      // keep it where it was while the others move
      Object.assign(el.style, {
        position: "fixed",
        left: `${rect.left}px`,
        top: `${rect.top}px`,
        width: `${rect.width}px`,
      });
      const to = this.over(el, this.origin(el));
      this.animate(
        el,
        [
          { transform: "none", opacity: 1 },
          { transform: to, opacity: 0 },
        ],
        done,
      );
    },
  },
};

function reducedMotion() {
  return (
    typeof window !== "undefined" &&
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}
</script>

<style scoped lang="scss">
.focus-dim {
  position: absolute;
  inset: 0;
  z-index: 20;
  background: rgba(0, 0, 0, 0.55);
  pointer-events: none;
}
.focus-dim-enter-active,
.focus-dim-leave-active {
  transition: opacity 450ms;
}
.focus-dim-enter-from,
.focus-dim-leave-to {
  opacity: 0;
}

.focus-view {
  position: absolute;
  left: 50%;
  top: 50%;
  transform: translate(-50%, -50%);
  z-index: 21;
  width: min(92vw, 1200px);
  pointer-events: none;
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 2vmin;
}

.focus-person {
  position: relative;
  pointer-events: auto;
  // two people side by side, large; more get smaller
  width: min(40vw, 46vh, 520px);
  font-size: clamp(11px, 1.6vmin, 16px);
}
.count-3 .focus-person,
.count-4 .focus-person {
  width: min(30vw, 36vh, 420px);
}
.room .focus-person,
.count-5 .focus-person,
.count-6 .focus-person,
.count-7 .focus-person,
.count-8 .focus-person {
  width: min(28vw, 30vh, 360px);
}

// the corner token sits top-left: the volume button goes top-right
.focus-tile .focus-volume {
  left: auto;
  right: 6px;
  top: 6px;
}

.initial {
  font-size: 3em;
  color: rgba(255, 255, 255, 0.6);
}

.corner-token {
  position: absolute;
  width: 22%;
  height: auto;
  aspect-ratio: 1;
  left: -6%;
  top: -8%;
  pointer-events: none;
  box-shadow: 0 0 6px black;
  border-radius: 50%;
}
</style>
