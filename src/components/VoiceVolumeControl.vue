<template>
  <div
    class="voice-volume-control"
    data-test="voice-volume"
    :data-identity="identity"
    role="group"
    :aria-label="`Volume of ${who}, for you only`"
  >
    <div class="row">
      <button
        type="button"
        class="mute"
        data-test="voice-volume-mute"
        :aria-pressed="muted ? 'true' : 'false'"
        :aria-label="`Mute ${who} for you`"
        :title="muted ? `Unmute ${who} for you` : `Mute ${who} for you`"
        @click="toggleMute(identity)"
      >
        <font-awesome-icon :icon="muted ? 'volume-xmark' : 'volume-high'" />
      </button>
      <input
        type="range"
        class="slider"
        data-test="voice-volume-slider"
        :min="VOLUME.min"
        :max="VOLUME.max"
        :step="VOLUME.step"
        :value="volume"
        :aria-label="`Volume of ${who}`"
        :aria-valuetext="`${volume}%`"
        @input="onInput"
        @dblclick="setVolume(identity, VOLUME.default)"
      />
      <button
        type="button"
        class="percent"
        data-test="voice-volume-reset"
        :title="volume === VOLUME.default ? '100%' : 'Back to 100%'"
        :aria-label="`${volume}%: back to 100%`"
        :disabled="volume === VOLUME.default"
        @click="setVolume(identity, VOLUME.default)"
      >
        {{ volume }}%
      </button>
    </div>
    <p class="hint">Only you hear this change.</p>
  </div>
</template>

<script lang="ts">
// How loud one person's voice plays for you (#306): a mute toggle, a
// 0–200% slider (double-click or the percentage resets it to 100%). Kept in
// this browser only, for the signed-in account (src/game/voice/volumes.ts);
// nobody else can see or hear the change. It reads nothing about whether
// you can hear that person now: at night it must look the same for
// everyone, so it never says who is in a private conversation.
import { defineComponent } from "vue";
import { VOLUME, useVoiceVolumes } from "../game/voice/volumes.ts";

export default defineComponent({
  props: {
    /** Whose voice: their voice identity (member id, = account id). */
    identity: { type: String, required: true },
    /** Their name, for the labels. */
    name: { type: String, default: "" },
  },
  setup() {
    const { volumes, setVolume, toggleMute } = useVoiceVolumes();
    return { VOLUME, volumes, setVolume, toggleMute };
  },
  computed: {
    who(): string {
      return this.name || "this person";
    },
    volume(): number {
      return this.volumes[this.identity] ?? VOLUME.default;
    },
    muted(): boolean {
      return this.volume === 0;
    },
  },
  methods: {
    onInput(event: Event) {
      const input = event.target as HTMLInputElement;
      this.setVolume(this.identity, Number(input.value));
    },
  },
});
</script>

<style scoped lang="scss">
@import "../vars.scss";

.voice-volume-control {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 3px 0;
  white-space: nowrap;
  cursor: default;
}

.row {
  display: flex;
  align-items: center;
  gap: 6px;
}

// specific enough to win over the seat menu's own button style
.voice-volume-control .row button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: auto;
  margin: 0;
  padding: 0 2px;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  cursor: pointer;

  &:hover,
  &:focus-visible {
    color: red;
  }
  &:focus-visible {
    outline: 2px solid #008cf7;
  }
}

.voice-volume-control .row .mute {
  width: 1.4em;
  flex: none;

  &[aria-pressed="true"] {
    color: #ff6b6b;
  }
}

.voice-volume-control .row .percent {
  min-width: 3.2em;
  justify-content: flex-end;
  font-variant-numeric: tabular-nums;
  font-size: 90%;

  &:disabled {
    cursor: default;
    opacity: 0.8;

    &:hover {
      color: inherit;
    }
  }
}

.slider {
  flex: 1;
  min-width: 7em;
  height: 1.2em;
  margin: 0;
  background: transparent;
  accent-color: $townsfolk;
  cursor: pointer;
  touch-action: none;

  &:focus-visible {
    outline: 2px solid #008cf7;
    outline-offset: 2px;
  }
}

.hint {
  margin: 0;
  font-size: 75%;
  opacity: 0.7;
}
</style>
