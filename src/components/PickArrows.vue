<template>
  <!-- The pick vote's pointing (#355, #358), as at the table: an arrow from
       each player's seat to the seat they pick. Decoration: the counts on
       the seats and the panel say the same in words. -->
  <svg
    class="pick-arrows"
    :class="kind"
    data-test="pick-arrows"
    aria-hidden="true"
    :viewBox="`0 0 ${box.width} ${box.height}`"
  >
    <defs>
      <marker
        id="pick-arrow-head"
        viewBox="0 0 10 10"
        refX="8"
        refY="5"
        markerWidth="5"
        markerHeight="5"
        orient="auto-start-reverse"
      >
        <path d="M 0 0 L 10 5 L 0 10 z" class="head" />
      </marker>
    </defs>
    <line
      v-for="line in lines"
      :key="line.from + '>' + line.to"
      data-test="pick-arrow"
      :data-from="line.from"
      :data-to="line.to"
      :x1="line.x1"
      :y1="line.y1"
      :x2="line.x2"
      :y2="line.y2"
      marker-end="url(#pick-arrow-head)"
    />
  </svg>
</template>

<script>
import { pickArrows, useGame } from "../game";

/**
 * Draws `public.pick`'s picks (engine/slices/picks.ts) over the town square,
 * from seat card to seat card. Where the cards are is measured, so it
 * follows the circle's size, the Camera Size and the window.
 */
export default {
  setup() {
    const game = useGame();
    return {
      view: game.view,
      observer: /** @type {ResizeObserver | null} */ (null),
    };
  },
  data() {
    return {
      box: { width: 0, height: 0 },
      // bumped when the layout may have moved, to measure again
      layout: 0,
    };
  },
  computed: {
    kind() {
      return this.view.public.pick?.kind ?? null;
    },
    arrows() {
      return pickArrows(this.view);
    },
    lines() {
      void this.layout;
      return this.arrows.flatMap(({ from, to }) => {
        const a = this.seatBox(from);
        const b = this.seatBox(to);
        if (!a || !b) return [];
        const dx = b.x - a.x;
        const dy = b.y - a.y;
        const length = Math.hypot(dx, dy) || 1;
        // start at the picker's card edge, stop short of the target's
        const start = Math.min(a.r * 0.6, length / 3);
        const end = Math.min(b.r * 0.75, length / 3);
        return [
          {
            from,
            to,
            x1: a.x + (dx / length) * start,
            y1: a.y + (dy / length) * start,
            x2: b.x - (dx / length) * end,
            y2: b.y - (dy / length) * end,
          },
        ];
      });
    },
  },
  watch: {
    // seats may move or appear while the vote is open
    "view.public.seats"() {
      this.remeasure();
    },
    arrows() {
      this.remeasure();
    },
  },
  mounted() {
    this.remeasure();
    if (typeof ResizeObserver === "undefined") return;
    const square = this.square();
    if (!square) return;
    this.observer = new ResizeObserver(() => this.remeasure());
    this.observer.observe(square);
  },
  beforeUnmount() {
    this.observer?.disconnect();
  },
  methods: {
    /** The town square the seats are in (this overlay's parent). */
    square() {
      return this.$el?.parentElement ?? null;
    },
    remeasure() {
      this.$nextTick(() => {
        if (!this.$el?.getBoundingClientRect) return;
        const r = this.$el.getBoundingClientRect();
        this.box = { width: r.width, height: r.height };
        this.layout += 1;
      });
    },
    /** A seat card's centre and half-width, relative to this overlay. */
    seatBox(seat) {
      const square = this.square();
      const li = square?.querySelector(
        `[data-test="seat"][data-seat="${seat}"]`,
      );
      if (!li) return null;
      const card = li.querySelector(".seat-card") ?? li;
      const r = card.getBoundingClientRect();
      const o = this.$el.getBoundingClientRect();
      return {
        x: r.left + r.width / 2 - o.left,
        y: r.top + r.height / 2 - o.top,
        r: r.width / 2,
      };
    },
  },
};
</script>

<style scoped lang="scss">
@import "../vars.scss";

.pick-arrows {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  pointer-events: none;
  overflow: visible;
  // over most seat cards (their z-index goes to 20 at most), under the
  // panel in the middle (#pick-vote, 20), the envelopes (40) and menus (55)
  z-index: 19;
  filter: drop-shadow(0 0 3px rgba(0, 0, 0, 0.9));

  line {
    stroke: $demon;
    stroke-width: 4;
    stroke-linecap: round;
    opacity: 0.85;
  }
  .head {
    fill: $demon;
  }
  &.fiddler {
    line {
      stroke: $fabled;
    }
    .head {
      fill: $fabled;
    }
  }
}
</style>
