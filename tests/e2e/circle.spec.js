// The town square seats are on a true circle, never an oval, on any screen.
const { test, expect } = require("@playwright/test");
const {
  hostSession,
  openPerson,
  closeGather,
  openGather,
  seats,
  uniqueSessionId,
} = require("./helpers");

test.afterEach(async ({ browser }) => {
  for (const context of browser.contexts()) await context.close();
});

const screens = [
  { name: "desktop", viewport: { width: 1440, height: 900 } },
  { name: "wide", viewport: { width: 2560, height: 1440 } },
  { name: "phone upright", viewport: { width: 390, height: 844 } },
  { name: "phone sideways", viewport: { width: 844, height: 390 } },
];

for (const { name, viewport } of screens) {
  for (const count of [5, 12, 15, 20]) {
    test(`${count} seats sit on a circle on a ${name} screen`, async ({
      browser,
    }) => {
      const st = await openPerson(browser, "/", { viewport });
      await hostSession(st, uniqueSessionId());
      const gather = await openGather(st);
      while ((await seats(st).count()) < count) {
        const have = await seats(st).count();
        await gather.locator('[data-test="gather-add"]').click();
        await expect(seats(st)).toHaveCount(have + 1);
      }
      await closeGather(st);
      // let the seats settle after the last one arrives
      await st.waitForTimeout(500);

      // the seat cards (square), and the circle they sit on
      const cards = await seats(st).evaluateAll((lis) =>
        lis.map((li) => {
          const r = li.querySelector(".seat-card").getBoundingClientRect();
          return { x: r.x, y: r.y, w: r.width, h: r.height };
        }),
      );
      expect(cards).toHaveLength(count);
      const ring = await st.locator('[data-test="circle"]').boundingBox();
      // the ring itself is a square: as wide as it is tall
      expect(Math.abs(ring.width - ring.height)).toBeLessThan(1);
      const centres = cards.map((b) => ({
        x: b.x + b.w / 2,
        y: b.y + b.h / 2,
      }));
      const cx = ring.x + ring.width / 2;
      const cy = ring.y + ring.height / 2;
      const radii = centres.map((c) => Math.hypot(c.x - cx, c.y - cy));
      // every seat the same distance from the centre: the x and y radii
      // are equal (a few px for rounding)
      expect(Math.max(...radii) - Math.min(...radii)).toBeLessThan(3);
      const xr = Math.max(...centres.map((c) => Math.abs(c.x - cx)));
      const yr = Math.max(...centres.map((c) => Math.abs(c.y - cy)));
      // (5 seats have none at the sides, so compare x and y from 8 up)
      if (count >= 8) expect(Math.abs(xr - yr)).toBeLessThan(3);

      // neighbouring cards do not overlap each other
      for (let i = 0; i < cards.length; i++) {
        const a = cards[i];
        const b = cards[(i + 1) % cards.length];
        const overlapX = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const overlapY = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        expect(
          overlapX > 1 && overlapY > 1,
          `seats ${i + 1} and ${((i + 1) % cards.length) + 1} overlap`,
        ).toBe(false);
      }

      // and the ring stays clear of the edge tabs
      const tabs = await st
        .locator('[data-test="edge-tabs"]')
        .evaluateAll((els) =>
          els.map((el) => {
            const r = el.getBoundingClientRect();
            return { left: r.left, right: r.right };
          }),
        );
      const left = Math.min(...cards.map((c) => c.x));
      const right = Math.max(...cards.map((c) => c.x + c.w));
      for (const tab of tabs) {
        if (tab.right < viewport.width / 2) {
          expect(left).toBeGreaterThanOrEqual(tab.right - 1);
        } else {
          expect(right).toBeLessThanOrEqual(tab.left + 1);
        }
      }
    });
  }
}
