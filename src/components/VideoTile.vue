<template>
  <div
    class="video-tile"
    :class="{ speaking, empty: !track, mirror, dimmed }"
    data-test="video-tile"
    :data-identity="identity || ''"
    :data-live="track ? 'true' : 'false'"
  >
    <video
      v-show="track"
      ref="video"
      autoplay
      muted
      playsinline
      disablepictureinpicture
    ></video>
    <div v-if="!track" class="placeholder">
      <slot name="placeholder">
        <font-awesome-icon icon="video-slash" />
      </slot>
    </div>
    <div v-if="caption" class="caption">
      <span class="name">{{ name }}</span>
      <span
        v-if="pronouns"
        class="pronouns"
        data-test="tile-pronouns"
        :title="pronouns"
        >{{ pronouns }}</span
      >
      <font-awesome-icon
        v-if="micMuted"
        icon="microphone-slash"
        class="mic-off"
        title="Muted"
      />
    </div>
    <slot />
  </div>
</template>

<script lang="ts">
// One person's camera (#129): their LiveKit video track, attached to a muted
// <video> (the sound plays through voice), with a caption bar (name, and a
// muted-microphone sign). Without a camera it shows a placeholder, or
// nothing when the parent hides empty tiles. The voice client picks the
// layer: low for cards, high in the focus view (VoiceClient.setFocused).
import { defineComponent } from "vue";
import { useVoice, type MediaTrackLike } from "../game/voice";

export default defineComponent({
  props: {
    /** Whose camera: their voice identity (a member id). */
    identity: { type: [String, null], default: null },
    name: { type: String, default: "" },
    /** Their pronouns (#307), shown subdued after the name; "" for none. */
    pronouns: { type: String, default: "" },
    speaking: { type: Boolean, default: false },
    micMuted: { type: Boolean, default: false },
    /** Show the name bar. */
    caption: { type: Boolean, default: true },
    /** Our own camera: shown mirrored, as in a mirror. */
    mirror: { type: Boolean, default: false },
    /** Dim the picture (camera or placeholder): its person is away (#246). */
    dimmed: { type: Boolean, default: false },
  },
  setup() {
    // the attached track stays a plain object: LiveKit's tracks don't
    // survive Vue's reactive proxies
    const held: { track: MediaTrackLike | null } = { track: null };
    return { videos: useVoice().videos, held };
  },
  computed: {
    track() {
      return (this.identity && this.videos[this.identity]) || null;
    },
  },
  watch: {
    track() {
      this.attach();
    },
  },
  mounted() {
    this.attach();
  },
  beforeUnmount() {
    this.detach();
  },
  methods: {
    attach() {
      if (this.held.track === this.track) return;
      this.detach();
      const el = this.videoElement();
      if (!this.track || !el) return;
      this.track.attach(el);
      this.held.track = this.track;
    },
    detach() {
      const el = this.videoElement();
      if (this.held.track && el) this.held.track.detach(el);
      this.held.track = null;
    },
    videoElement() {
      return this.$refs.video as HTMLVideoElement | undefined;
    },
  },
});
</script>

<style scoped lang="scss">
.video-tile {
  position: relative;
  aspect-ratio: 4 / 3;
  border-radius: 8px;
  overflow: hidden;
  background: rgba(0, 0, 0, 0.75);
  border: 2px solid rgba(255, 255, 255, 0.6);
  box-shadow: 0 0 6px black;
  transition:
    border-color 200ms,
    box-shadow 200ms;

  &.speaking {
    border-color: #6dd36d;
    box-shadow: 0 0 10px #6dd36d;
  }

  // away from the town square (#246): the picture dims a little; slotted
  // overlays (the invite buttons) don't
  > video,
  > .placeholder {
    transition: opacity 300ms ease;

    @media (prefers-reduced-motion: reduce) {
      transition: none;
    }
  }
  &.dimmed > video,
  &.dimmed > .placeholder {
    opacity: 0.45;
  }

  &.mirror video {
    transform: scaleX(-1);
  }

  video {
    width: 100%;
    height: 100%;
    object-fit: cover;
    display: block;
  }
}

.placeholder {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  color: rgba(255, 255, 255, 0.5);
  font-size: 1.4em;
}

.caption {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 1px 5px;
  background: rgba(0, 0, 0, 0.6);
  color: white;
  font-size: 0.75em;
  line-height: 1.4;
  white-space: nowrap;

  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    flex: 0 1 auto;
    min-width: 0;
  }
  .pronouns {
    overflow: hidden;
    text-overflow: ellipsis;
    flex: 0 2 auto;
    min-width: 0;
    opacity: 0.75;
    font-size: 0.9em;
  }
  // the muted sign stays at the right edge
  .mic-off {
    margin-left: auto;
  }
  .mic-off {
    color: #ff6b6b;
    flex: none;
  }
}
</style>
