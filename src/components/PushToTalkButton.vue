<template>
  <!-- Push to talk on a phone or touch screen (#303): a large button to hold
       while talking, since the mic toggle at the top right is small. -->
  <button
    v-if="shown"
    type="button"
    class="push-to-talk"
    :class="{ transmitting: state.talking }"
    data-test="push-to-talk-button"
    :data-transmitting="state.talking ? 'true' : 'false'"
    :aria-pressed="state.talking"
    :aria-label="label"
    :title="label"
    :disabled="!canTalk"
    @pointerdown="hold.onPointerdown"
    @pointerup="hold.onPointerEnd"
    @pointercancel="hold.onPointerEnd"
    @lostpointercapture="hold.onPointerEnd"
    @keydown="hold.onKeydown"
    @keyup="hold.onKeyup"
    @blur="hold.onBlur"
    @contextmenu.prevent
  >
    <font-awesome-icon icon="microphone" />
    <span class="caption" aria-hidden="true">{{
      state.talking ? "Talking" : "Hold to talk"
    }}</span>
  </button>
</template>

<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";
import { useVoice } from "../game/voice";
import { useLayoutStore } from "../stores/layout";
import { useHoldToTalk } from "./holdToTalk.ts";

/** A touch screen: the finger is the pointer. */
const COARSE_QUERY = "(pointer: coarse)";

const voice = useVoice();
const state = voice.state;
const layout = useLayoutStore();
const hold = useHoldToTalk();

const media =
  typeof window !== "undefined" ? window.matchMedia?.(COARSE_QUERY) : null;
const coarse = ref(!!media?.matches);
const onMedia = (e: MediaQueryListEvent) => (coarse.value = e.matches);
media?.addEventListener?.("change", onMedia);
onBeforeUnmount(() => media?.removeEventListener?.("change", onMedia));

/** As the mic toggle: a seat, in voice. Deafened, a press does nothing. */
const canTalk = computed(
  () =>
    state.value.canPublish &&
    !state.value.deafened &&
    (state.value.status === "on" || state.value.status === "reconnecting"),
);

const shown = computed(
  () =>
    voice.available.value &&
    voice.pushToTalk.value &&
    state.value.canPublish &&
    state.value.status !== "off" &&
    (layout.narrow || coarse.value),
);

const label = computed(() => {
  if (state.value.deafened) return "Deafened: hear everyone again to talk";
  return state.value.talking ? "Talking" : "Hold to talk";
});
</script>

<style scoped lang="scss">
.push-to-talk {
  // at the right edge, above the bottom sheets (text chat's input and
  // Send) and below the right-hand tabs
  position: fixed;
  right: 10px;
  bottom: calc(30vh + env(safe-area-inset-bottom, 0px));
  z-index: 70;
  width: 76px;
  height: 76px;
  border-radius: 50%;
  border: 3px solid rgba(255, 255, 255, 0.6);
  background: rgba(0, 0, 0, 0.7);
  color: white;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 0;
  font-size: 28px;
  cursor: pointer;
  filter: drop-shadow(0 4px 8px rgba(0, 0, 0, 0.6));
  touch-action: none;
  user-select: none;
  -webkit-user-select: none;
  -webkit-touch-callout: none;
  -webkit-tap-highlight-color: transparent;
  transition:
    background 80ms,
    border-color 80ms,
    box-shadow 80ms;

  .caption {
    font-size: 10px;
    line-height: 1;
    white-space: nowrap;
  }

  &:focus-visible {
    outline: 2px solid white;
    outline-offset: 3px;
  }
  &:disabled {
    opacity: 0.5;
    cursor: default;
  }
  &.transmitting {
    background: rgba(20, 110, 40, 0.9);
    border-color: #6dff8a;
    box-shadow:
      0 0 12px #6dff8a,
      0 0 24px rgba(46, 204, 64, 0.7);
  }
}
</style>
