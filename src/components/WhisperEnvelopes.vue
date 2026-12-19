<template>
  <!-- Neighbour envelopes (#333): a private text between two neighbours,
       as everyone at the table notices it. Decoration only: the chat
       itself is where messages are read. -->
  <div class="whispers" aria-hidden="true" data-test="whispers">
    <div
      v-for="e in envelopes"
      :key="e.key"
      :ref="(el) => start(e, el)"
      class="envelope"
      :class="[e.mode, e.size]"
      data-test="whisper-envelope"
      :data-size="e.size"
      :data-from="e.from"
      :data-to="e.to"
      :data-at="e.at"
      :data-mode="e.mode"
      :style="{
        width: e.width + 'px',
        height: Math.round(e.width * 0.7) + 'px',
        transform: e.mode === 'blip' ? `translate(${e.x}px, ${e.y}px)` : '',
      }"
    >
      <svg viewBox="0 0 20 14" preserveAspectRatio="none">
        <rect x="0.75" y="0.75" width="18.5" height="12.5" rx="1.5" />
        <path d="M1 1.5 L10 8 L19 1.5" />
      </svg>
    </div>
  </div>
</template>

<script>
import { useGame } from "../game";
import { useUiStore } from "../stores/ui";
import {
  arcPoints,
  BLIP_MS,
  envelopeWidth,
  FLY_MS,
  freshWhispers,
  prefersReducedMotion,
} from "../game/whispers.ts";

/**
 * Draws `public.whispers` (engine/slices/chat.ts) as envelopes over the
 * town square, each once, as it arrives: never the ones already there when
 * the game is first seen (a reload, joining, another session), nor stale
 * ones a reconnect brings (src/game/whispers.ts).
 *
 * With Show Animations off or prefers-reduced-motion, nothing moves: a
 * faint envelope shows at both seats for a moment instead. The envelope is
 * game information (who is texting whom), so turning animations off must
 * not hide it from anyone.
 */
export default {
  setup() {
    const game = useGame();
    return {
      view: game.view,
      me: game.me,
      ui: useUiStore(),
      // not reactive: bookkeeping only
      seen: /** @type {number | null} */ (null),
      seenMe: /** @type {string | null} */ (null),
      timers: /** @type {Set<ReturnType<typeof setTimeout>>} */ (new Set()),
      started: /** @type {WeakSet<object>} */ (new WeakSet()),
    };
  },
  data() {
    return {
      /**
       * Envelopes on screen.
       * @type {{ key: string, mode: string, size: string, from: string, to: string, at: string, x: number, y: number, width: number, path?: { x: number, y: number }[] }[]}
       */
      envelopes: [],
    };
  },
  watch: {
    view: {
      immediate: true,
      handler(view) {
        const me = this.me ?? null;
        const fresh =
          this.seen === null || me !== this.seenMe || view.version < this.seen
            ? [] // a first look, someone else, or another game: no replays
            : freshWhispers(view.public.whispers, this.seen, view.version);
        this.seen = view.version;
        this.seenMe = me;
        if (fresh.length) this.$nextTick(() => fresh.forEach(this.show));
      },
    },
  },
  beforeUnmount() {
    this.timers.forEach(clearTimeout);
    this.timers.clear();
  },
  methods: {
    /** Where a seat's card is, relative to this overlay, or null. */
    seatBox(seat) {
      const root = this.$el?.parentElement;
      const li = root?.querySelector(`[data-test="seat"][data-seat="${seat}"]`);
      if (!li) return null;
      const card = li.querySelector(".seat-card") ?? li;
      const r = card.getBoundingClientRect();
      const o = this.$el.getBoundingClientRect();
      return {
        x: r.left + r.width / 2 - o.left,
        y: r.top + r.height / 2 - o.top,
        width: r.width,
      };
    },
    /** The middle of the circle of seats, relative to this overlay. */
    centre() {
      const circle = this.$el?.parentElement?.querySelector(".circle");
      const o = this.$el.getBoundingClientRect();
      if (!circle) return { x: o.width / 2, y: o.height / 2 };
      const r = circle.getBoundingClientRect();
      return {
        x: r.left + r.width / 2 - o.left,
        y: r.top + r.height / 2 - o.top,
      };
    },
    show(whisper) {
      const from = this.seatBox(whisper.from);
      const to = this.seatBox(whisper.to);
      if (!from || !to) return;
      const width = envelopeWidth(whisper.size, Math.min(from.width, to.width));
      const base = {
        size: whisper.size,
        from: whisper.from,
        to: whisper.to,
        width,
      };
      const still = this.ui.isStatic || prefersReducedMotion();
      if (still) {
        // a faint envelope at both seats, motionless, then gone
        const pair = [
          { key: `${whisper.id}-from`, at: "from", x: from.x, y: from.y },
          { key: `${whisper.id}-to`, at: "to", x: to.x, y: to.y },
        ].map((e) => ({ ...base, ...e, mode: "blip" }));
        this.envelopes.push(...pair);
        this.later(BLIP_MS, () => pair.forEach((e) => this.remove(e.key)));
        return;
      }
      this.envelopes.push({
        ...base,
        key: `${whisper.id}`,
        mode: "fly",
        at: "between",
        x: from.x,
        y: from.y,
        path: arcPoints(from, to, this.centre()),
      });
    },
    /** Start a flying envelope's animation once its element exists. */
    start(envelope, el) {
      if (!el || envelope.mode !== "fly" || this.started.has(el)) return;
      this.started.add(el);
      const done = () => this.remove(envelope.key);
      if (typeof el.animate !== "function") {
        this.later(FLY_MS, done);
        return;
      }
      const last = envelope.path.length - 1;
      const tilt = envelope.path[last].x >= envelope.path[0].x ? 8 : -8;
      const frames = envelope.path.map((p, i) => {
        const t = i / last;
        return {
          offset: t,
          transform: `translate(${p.x}px, ${p.y}px) translate(-50%, -50%) rotate(${tilt * Math.sin(Math.PI * t)}deg) scale(${0.8 + 0.2 * Math.sin(Math.PI * t)})`,
          // fade in quickly, hold, fade out on arrival
          opacity: t < 0.15 ? t / 0.15 : t > 0.7 ? (1 - t) / 0.3 : 1,
        };
      });
      const animation = el.animate(frames, {
        duration: FLY_MS,
        easing: "ease-in-out",
        fill: "forwards",
      });
      animation.onfinish = done;
      animation.oncancel = done;
    },
    remove(key) {
      this.envelopes = this.envelopes.filter((e) => e.key !== key);
    },
    later(ms, fn) {
      const timer = setTimeout(() => {
        this.timers.delete(timer);
        fn();
      }, ms);
      this.timers.add(timer);
    },
  },
};
</script>

<style scoped lang="scss">
.whispers {
  position: absolute;
  inset: 0;
  pointer-events: none;
  overflow: visible;
  // over the seats (their menus go to 55), under menus and modals
  z-index: 40;
}
.envelope {
  position: absolute;
  left: 0;
  top: 0;
  opacity: 0;
  filter: drop-shadow(0 1px 2px rgba(0, 0, 0, 0.6));
  svg {
    display: block;
    width: 100%;
    height: 100%;
    overflow: visible;
  }
  rect {
    fill: #f1e6cc;
    stroke: #5b4630;
    stroke-width: 1.2;
    vector-effect: non-scaling-stroke;
  }
  path {
    fill: none;
    stroke: #5b4630;
    stroke-width: 1.2;
    stroke-linejoin: round;
    vector-effect: non-scaling-stroke;
  }
  &.blip {
    // motionless: centred on the seat, faint
    margin: 0;
    translate: -50% -50%;
    opacity: 0.6;
  }
}
</style>
