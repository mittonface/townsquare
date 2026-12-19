/**
 * Neighbour envelopes (#333): when two neighbours text each other privately,
 * everyone sees a small envelope fly from the sender's seat to the
 * recipient's. The engine's `public.whispers` holds only the two seats, a
 * size bucket and an id (the version it was sent at); this module decides
 * which of them to show, and where to draw them. WhisperEnvelopes.vue draws.
 */
import type { Whisper, WhisperSize } from "../../engine/index.ts";

/** How long an envelope flies, ms. */
export const FLY_MS = 1000;
/** How long the motionless envelopes (animations off, reduced motion) show, ms. */
export const BLIP_MS = 1400;
/**
 * A whisper sent more than this many versions before the view that brings
 * it is old news (a reconnect after a while): it isn't shown.
 */
export const STALE_AFTER = 10;

/** The envelope's width as a share of the seat card's (the Camera Size follows). */
export const ENVELOPE_SCALE: Record<WhisperSize, number> = {
  small: 0.2,
  medium: 0.3,
  large: 0.42,
};
/** Never smaller than this, px, so a small envelope on a small card still shows. */
export const MIN_ENVELOPE_PX = 12;

/** The envelope's width, px, for a seat card `cardWidth` px wide. */
export const envelopeWidth = (size: WhisperSize, cardWidth: number): number =>
  Math.max(MIN_ENVELOPE_PX, Math.round(cardWidth * ENVELOPE_SCALE[size]));

/**
 * The whispers to show now: those newer than `seen` (the version of the
 * last view shown), and not stale in a view at `version`. Oldest first.
 */
export function freshWhispers(
  whispers: readonly Whisper[],
  seen: number,
  version: number,
): Whisper[] {
  return whispers.filter((w) => w.id > seen && version - w.id < STALE_AFTER);
}

export interface Point {
  x: number;
  y: number;
}

/**
 * Points along a short arc from `from` to `to`: a quadratic curve bowed
 * away from `centre` (the middle of the circle), so the envelope never cuts
 * across the square. `steps + 1` points, the ends included.
 */
export function arcPoints(
  from: Point,
  to: Point,
  centre: Point,
  steps = 10,
): Point[] {
  const mid = { x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 };
  const dx = to.x - from.x;
  const dy = to.y - from.y;
  const length = Math.hypot(dx, dy) || 1;
  // a normal to the line, turned to point away from the centre
  let nx = -dy / length;
  let ny = dx / length;
  if ((mid.x - centre.x) * nx + (mid.y - centre.y) * ny < 0) {
    nx = -nx;
    ny = -ny;
  }
  const bow = length * 0.3;
  const control = { x: mid.x + nx * bow, y: mid.y + ny * bow };
  const points: Point[] = [];
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const a = (1 - t) * (1 - t);
    const b = 2 * (1 - t) * t;
    const c = t * t;
    points.push({
      x: a * from.x + b * control.x + c * to.x,
      y: a * from.y + b * control.y + c * to.y,
    });
  }
  return points;
}

/** Whether the viewer asked their system for less motion. */
export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}
