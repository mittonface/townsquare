import { describe, expect, it } from "vitest";
import { cardFit, cardSize, seatPlacement } from "@/utils/seatLayout";

describe("seat placement on the circle", () => {
  it("puts the first seat at the top with its token below the card and its label above", () => {
    expect(seatPlacement(0, 8)).toEqual({
      x: 0,
      y: -1,
      tokenX: 0,
      tokenY: 1,
      inward: "bottom",
      labelAbove: true,
    });
  });

  it("goes clockwise: right, bottom, left, each token facing the centre", () => {
    expect(seatPlacement(2, 8)).toMatchObject({
      x: 1,
      y: 0,
      tokenX: -1,
      tokenY: 0,
      inward: "left",
      labelAbove: false,
    });
    expect(seatPlacement(4, 8)).toMatchObject({
      x: 0,
      y: 1,
      tokenY: -1,
      inward: "top",
      labelAbove: false,
    });
    expect(seatPlacement(6, 8)).toMatchObject({
      x: -1,
      tokenX: 1,
      inward: "right",
    });
  });

  it("puts a diagonal seat's token on the card's inner corner", () => {
    const p = seatPlacement(1, 8);
    expect(p.tokenX).toBe(-1);
    expect(p.tokenY).toBe(1);
    expect(p.labelAbove).toBe(true);
    const q = seatPlacement(3, 8);
    expect([q.tokenX, q.tokenY]).toEqual([-1, -1]);
    expect(q.labelAbove).toBe(false);
  });

  it("keeps every token on the card's outline, for any seat count", () => {
    for (let count = 1; count <= 20; count++) {
      for (let i = 0; i < count; i++) {
        const p = seatPlacement(i, count);
        expect(Math.max(Math.abs(p.tokenX), Math.abs(p.tokenY))).toBe(1);
        // a true circle: every seat the same distance from the centre, so
        // the x and y radii are equal (never an oval)
        expect(Math.hypot(p.x, p.y)).toBeCloseTo(1, 2);
      }
    }
  });

  it("shrinks the cards as seats are added", () => {
    const sizes = [5, 8, 12, 15, 20].map(cardSize);
    expect([...sizes].sort((a, b) => b - a)).toEqual(sizes);
    expect(cardSize(20)).toBeGreaterThan(8);
  });

  it("lets cards grow less as seats are added, so neighbours keep clear", () => {
    const fits = [5, 8, 12, 15, 20].map(cardFit);
    expect([...fits].sort((a, b) => b - a)).toEqual(fits);
    // adjacent square cards on the diagonal: 20 seats on a circle of radius
    // R have centres 2R sin(pi/20) apart, so a card of fit * R fits
    expect(cardFit(20) * Math.SQRT1_2).toBeLessThan(2 * Math.sin(Math.PI / 20));
  });
});
