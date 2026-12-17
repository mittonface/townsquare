/**
 * Where a seat's card sits on the town square (#148): seats go clockwise
 * from the top on a circle (never an oval) as big as fits the space
 * between the edge tabs, upright. The character token overlaps the card on the side facing the
 * centre (the inner corner for diagonal seats), reminders go further in,
 * and the name label sits above the card in the top half, below it
 * elsewhere.
 */

/** Which side of the card faces the centre (where the token goes). */
export type Inward = "top" | "bottom" | "left" | "right";

export interface SeatPlacement {
  /** Position on the unit circle, -1..1 from its centre (x right, y down). */
  x: number;
  y: number;
  /**
   * The token's centre on the card, -1..1 from the card's centre: on the
   * edge (or corner) facing the circle's centre.
   */
  tokenX: number;
  tokenY: number;
  /** The side of the card facing the centre, by the dominant direction. */
  inward: Inward;
  /** The name label goes above the card (seats in the top half). */
  labelAbove: boolean;
}

const round = (n: number) => Math.round(n * 1000) / 1000 || 0;

/** The placement of seat `index` (0 at the top) of `count`. */
export function seatPlacement(index: number, count: number): SeatPlacement {
  const angle = count > 0 ? (index / count) * 2 * Math.PI : 0;
  const x = Math.sin(angle);
  const y = -Math.cos(angle);
  // towards the centre, stretched to the card's square outline, so a
  // diagonal seat's token sits on the inner corner
  const scale = Math.max(Math.abs(x), Math.abs(y)) || 1;
  const tokenX = -x / scale;
  const tokenY = -y / scale;
  const inward: Inward =
    Math.abs(y) >= Math.abs(x)
      ? y < 0
        ? "bottom"
        : "top"
      : x < 0
        ? "right"
        : "left";
  return {
    x: round(x),
    y: round(y),
    tokenX: round(tokenX),
    tokenY: round(tokenY),
    inward,
    labelAbove: y < -0.35,
  };
}

/**
 * The card's size for `count` seats, in percent of the town square's shorter side
 * (the circle's diameter), before the zoom setting. Fewer seats
 * get bigger cards; 15 to 20 still fit around the circle.
 */
export function cardSize(count: number): number {
  if (count < 7) return 17;
  if (count <= 10) return 15;
  if (count <= 15) return 11;
  return 9;
}

/**
 * How big a card may be for `count` seats, as a multiple of the circle's
 * radius to the card centres (a - the card's side over that radius): the
 * largest at which neighbouring square cards, even side by side on a
 * diagonal, still keep a small gap. The stylesheet turns it into a size
 * that fits the circle, so 20 seats on a phone never overlap.
 */
export function cardFit(count: number): number {
  if (count < 4) return 99;
  return round(Math.SQRT2 * Math.sin(Math.PI / count) * 0.92);
}
