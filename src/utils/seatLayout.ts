/**
 * Where a seat's card sits on the town square (#148): seats go clockwise
 * from the top on a circle (never an oval) as big as fits the space
 * between the edge tabs, upright. The character token overlaps the card on the side facing the
 * centre (the inner corner for diagonal seats), reminders go further in
 * along the line from the seat to the centre, and the name label sits above the card in the top half, below it
 * elsewhere.
 */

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
  /**
   * The unit vector from the seat towards the circle's centre: the token
   * sits on this line, and its reminders run along it (#369).
   */
  inX: number;
  inY: number;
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
  return {
    x: round(x),
    y: round(y),
    tokenX: round(tokenX),
    tokenY: round(tokenY),
    inX: round(-x),
    inY: round(-y),
    labelAbove: y < -0.35,
  };
}

/** How many reminders go in a lane before the next lane starts. */
export const REMINDERS_PER_LANE = 3;

/**
 * Where reminder `index` of a seat sits (#369), in reminder steps from the
 * token towards the centre (`step`) and lanes across that line (`lane`:
 * 0, then 1, -1, 2, ... either side). The first lane runs straight in from the token;
 * further reminders fill lanes alternately either side of it, half a step
 * further in so they nest between the first lane's.
 */
export function reminderSpot(index: number): { step: number; lane: number } {
  const laneIndex = Math.floor(index / REMINDERS_PER_LANE);
  const lane = laneIndex % 2 ? (laneIndex + 1) / 2 : -laneIndex / 2;
  const stagger = Math.abs(lane) % 2 ? 0.5 : 0;
  return { step: (index % REMINDERS_PER_LANE) + stagger, lane: lane || 0 };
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
