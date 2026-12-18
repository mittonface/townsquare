<template>
  <section
    class="floating-window"
    data-test="floating-window"
    :data-panel="panel"
    role="dialog"
    :aria-labelledby="titleId"
    :style="style"
    @pointerdown.capture="$emit('focus')"
    @focusin="$emit('focus')"
  >
    <header
      class="title-bar"
      data-test="floating-titlebar"
      tabindex="0"
      :title="'Drag to move. Arrow keys move it; Shift+arrows resize it.'"
      @pointerdown="startDrag"
      @keydown="keyMove"
      @keyup.stop
    >
      <h2 :id="titleId" class="title">
        <slot name="icon" />
        {{ title }}
      </h2>
      <button
        type="button"
        class="window-button"
        data-test="floating-dock"
        :title="'Dock ' + title + ' back into its tab'"
        :aria-label="'Dock ' + title + ' back into its tab'"
        @pointerdown.stop
        @click="$emit('dock')"
      >
        <font-awesome-icon icon="right-to-bracket" flip="horizontal" />
      </button>
      <button
        type="button"
        class="window-button"
        data-test="floating-close"
        :title="'Close ' + title"
        :aria-label="'Close ' + title"
        @pointerdown.stop
        @click="$emit('close')"
      >
        <font-awesome-icon icon="xmark" />
      </button>
    </header>
    <div class="window-body">
      <slot />
    </div>
    <span
      class="resize-grip"
      data-test="floating-resize"
      aria-hidden="true"
      @pointerdown="startResize"
    ></span>
  </section>
</template>

<script>
// A left panel broken out of its tab (#148): moved by its title bar (or the
// arrow keys there), resized by the corner grip (or Shift+arrows), docked
// back or closed by its buttons. It always stays inside the viewport
// (src/utils/layout.ts clamps it); the layout store keeps where it is.
import { dragRect, resizeRect } from "../../utils/layout";

/** @typedef {import("../../utils/layout").Rect} Rect */
/** @typedef {import("../../utils/layout").Size} Size */

const STEP = 10;

let ids = 0;

export default {
  props: {
    panel: { type: String, required: true },
    title: { type: String, required: true },
    /** Where it is, already kept on screen. */
    rect: {
      type: /** @type {import("vue").PropType<Rect>} */ (Object),
      required: true,
    },
    viewport: {
      type: /** @type {import("vue").PropType<Size>} */ (Object),
      required: true,
    },
    zIndex: { type: Number, default: 80 },
  },
  emits: ["move", "dock", "close", "focus"],
  data() {
    return {
      titleId: `floating-title-${++ids}`,
      /** The rect while dragging or resizing; committed on release. */
      live: null,
    };
  },
  computed: {
    shown() {
      return this.live ?? this.rect;
    },
    style() {
      const { x, y, w, h } = this.shown;
      return {
        left: `${x}px`,
        top: `${y}px`,
        width: `${w}px`,
        height: `${h}px`,
        zIndex: this.zIndex,
      };
    },
  },
  methods: {
    startDrag(event) {
      if (event.button !== 0) return;
      this.track(event, (dx, dy, start) =>
        dragRect(start, dx, dy, this.viewport),
      );
    },
    startResize(event) {
      if (event.button !== 0) return;
      event.stopPropagation();
      this.track(event, (dx, dy, start) =>
        resizeRect(start, dx, dy, this.viewport),
      );
    },
    /** Follow the pointer until it is released, then save the result. */
    track(event, next) {
      event.preventDefault();
      const start = { ...this.rect };
      const { clientX, clientY, pointerId } = event;
      const target = event.currentTarget;
      target.setPointerCapture?.(pointerId);
      const move = (e) => {
        this.live = next(e.clientX - clientX, e.clientY - clientY, start);
      };
      const end = () => {
        target.removeEventListener("pointermove", move);
        target.removeEventListener("pointerup", end);
        target.removeEventListener("pointercancel", end);
        if (this.live) this.$emit("move", this.live);
        this.live = null;
      };
      target.addEventListener("pointermove", move);
      target.addEventListener("pointerup", end);
      target.addEventListener("pointercancel", end);
    },
    /** Arrow keys on the title bar move the window; with Shift they resize it. */
    keyMove(event) {
      const delta = {
        ArrowLeft: [-STEP, 0],
        ArrowRight: [STEP, 0],
        ArrowUp: [0, -STEP],
        ArrowDown: [0, STEP],
      }[event.key];
      if (!delta || event.target !== event.currentTarget) return;
      event.preventDefault();
      event.stopPropagation();
      const [dx, dy] = delta;
      this.$emit(
        "move",
        event.shiftKey
          ? resizeRect(this.rect, dx, dy, this.viewport)
          : dragRect(this.rect, dx, dy, this.viewport),
      );
    },
  },
};
</script>

<style scoped lang="scss">
.floating-window {
  position: fixed;
  display: flex;
  flex-direction: column;
  background: #0d0d0d;
  border: 3px solid black;
  border-radius: 10px;
  box-shadow: 0 4px 18px black;
  font-size: 80%;
  overflow: hidden;
  pointer-events: auto;
}

.title-bar {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 2px 4px 2px 10px;
  background: linear-gradient(to right, rgba(31, 101, 255, 0.45), transparent);
  border-bottom: 1px solid rgba(255, 255, 255, 0.2);
  cursor: grab;
  touch-action: none;
  flex-shrink: 0;

  &:active {
    cursor: grabbing;
  }
  &:focus-visible {
    outline: 2px solid white;
    outline-offset: -2px;
  }
}

.title {
  flex: 1;
  margin: 0;
  font-size: 110%;
  text-align: left;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.window-button {
  background: none;
  border: none;
  color: white;
  cursor: pointer;
  opacity: 0.7;
  padding: 4px 6px;
  font-size: 110%;
  &:hover,
  &:focus-visible {
    opacity: 1;
    color: red;
  }
}

.window-body {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
  overflow: hidden;
}

.resize-grip {
  position: absolute;
  right: 0;
  bottom: 0;
  width: 16px;
  height: 16px;
  cursor: nwse-resize;
  touch-action: none;
  background: linear-gradient(
    135deg,
    transparent 50%,
    rgba(255, 255, 255, 0.5) 50%,
    rgba(255, 255, 255, 0.5) 60%,
    transparent 60%,
    transparent 70%,
    rgba(255, 255, 255, 0.5) 70%,
    rgba(255, 255, 255, 0.5) 80%,
    transparent 80%
  );
}
</style>
