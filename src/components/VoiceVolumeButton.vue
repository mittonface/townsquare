<template>
  <div
    class="voice-volume-button"
    :class="{ open, muted }"
    data-test="tile-volume"
    :data-identity="identity"
  >
    <button
      ref="toggle"
      type="button"
      class="toggle"
      data-test="tile-volume-toggle"
      :aria-expanded="open ? 'true' : 'false'"
      :aria-controls="popoverId"
      :aria-label="`Volume of ${who}, for you`"
      :title="`Volume of ${who}, for you`"
      @click.stop="toggle"
      @keydown.esc.stop="close(true)"
    >
      <font-awesome-icon :icon="muted ? 'volume-xmark' : 'volume-high'" />
    </button>
    <!-- on the page, not in the tile, whose overflow is hidden -->
    <Teleport to="body">
      <div
        v-if="open"
        :id="popoverId"
        ref="popover"
        class="tile-volume-popover"
        data-test="tile-volume-popover"
        :style="position"
        @keydown.esc.stop="close(true)"
      >
        <VoiceVolumeControl :identity="identity" :name="name" />
      </div>
    </Teleport>
  </div>
</template>

<script lang="ts">
// A camera tile's speaker button (#306): opens that person's volume control
// (VoiceVolumeControl) in a small popover under it. For the storytellers'
// tiles and the focus view; seat cards have it in the seat menu instead.
// It shows on hover or focus of the tile, always on touch screens, and
// while that person is muted for you. Escape or a click elsewhere closes it.
import { defineComponent } from "vue";
import VoiceVolumeControl from "./VoiceVolumeControl.vue";
import { useVoiceVolumes } from "../game/voice/volumes.ts";

let next = 0;
const MARGIN = 8;
const WIDTH = 220;

export default defineComponent({
  components: { VoiceVolumeControl },
  props: {
    identity: { type: String, required: true },
    name: { type: String, default: "" },
  },
  setup() {
    return { volumes: useVoiceVolumes().volumes };
  },
  data() {
    return {
      open: false,
      popoverId: `tile-volume-${++next}`,
      position: {} as Record<string, string>,
    };
  },
  computed: {
    who(): string {
      return this.name || "this person";
    },
    muted(): boolean {
      return this.volumes[this.identity] === 0;
    },
  },
  watch: {
    open(open: boolean) {
      const events = ["pointerdown", "focusin"];
      for (const e of events) {
        if (open) document.addEventListener(e, this.onOutside, true);
        else document.removeEventListener(e, this.onOutside, true);
      }
      if (open) window.addEventListener("resize", this.onResize);
      else window.removeEventListener("resize", this.onResize);
    },
  },
  beforeUnmount() {
    this.open = false;
    for (const e of ["pointerdown", "focusin"]) {
      document.removeEventListener(e, this.onOutside, true);
    }
    window.removeEventListener("resize", this.onResize);
  },
  methods: {
    onResize() {
      this.close();
    },
    toggle() {
      if (this.open) {
        this.close();
        return;
      }
      this.place();
      this.open = true;
    },
    /** Under the button, kept on screen. */
    place() {
      const button = this.$refs.toggle as HTMLElement | undefined;
      const rect = button?.getBoundingClientRect();
      if (!rect) return;
      const maxLeft = window.innerWidth - WIDTH - MARGIN;
      const left = Math.max(MARGIN, Math.min(rect.left, maxLeft));
      this.position = {
        left: `${left}px`,
        top: `${rect.bottom + 4}px`,
        width: `${WIDTH}px`,
      };
    },
    close(refocus = false) {
      if (!this.open) return;
      this.open = false;
      if (refocus)
        (this.$refs.toggle as HTMLButtonElement | undefined)?.focus();
    },
    onOutside(event: Event) {
      const target = event.target as Node | null;
      const inside = [this.$refs.toggle, this.$refs.popover].some(
        (el) => el instanceof Node && target && el.contains(target),
      );
      if (!inside) this.close();
    },
  },
});
</script>

<style scoped lang="scss">
.voice-volume-button {
  position: absolute;
  top: 4px;
  left: 4px;
  z-index: 3;
  font-size: max(11px, 0.9em);
}

.toggle {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 1.9em;
  height: 1.9em;
  padding: 0;
  border: 1px solid rgba(255, 255, 255, 0.6);
  border-radius: 50%;
  background: rgba(0, 0, 0, 0.65);
  color: white;
  cursor: pointer;
  opacity: 0;
  transition: opacity 150ms;

  &:hover,
  &:focus-visible {
    color: red;
  }
  &:focus-visible {
    outline: 2px solid #008cf7;
    outline-offset: 1px;
  }
}

.muted .toggle {
  color: #ff6b6b;
}

// visible on hover or focus of the tile, while open or muted, and always
// where there is no hover
:global(.video-tile:hover) .toggle,
:global(.video-tile:focus-within) .toggle,
.open .toggle,
.muted .toggle {
  opacity: 1;
}
@media (hover: none) {
  .toggle {
    opacity: 1;
  }
}

.tile-volume-popover {
  position: fixed;
  // over the docks and floating panels (up to the 90s), under modals (100)
  z-index: 95;
  box-sizing: border-box;
  padding: 4px 8px;
  border: 2px solid black;
  border-radius: 8px;
  background: rgba(0, 0, 0, 0.85);
  box-shadow: 0 0 5px black;
  color: white;
  font-size: 13px;
}
</style>
