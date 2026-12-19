// Reminder tokens lay out radially (#369): from just inside each seat's
// character token, along the line from the seat towards the circle's
// centre, on every seat (diagonals too), for any seat count.
const path = require("path");
const { test, expect } = require("@playwright/test");
const {
  hostSession,
  openPerson,
  openGather,
  closeGather,
  seats,
  uniqueSessionId,
} = require("./helpers");

// REMINDER_SHOTS=<dir>: also save a screenshot of each circle
const SHOTS = process.env.REMINDER_SHOTS;

test.afterEach(async ({ browser }) => {
  for (const context of browser.contexts()) await context.close();
});

/** Storyteller: `per` reminders on every seat, picked from the modal. */
async function addReminders(st, per) {
  const modal = st.locator(".modal-backdrop");
  const count = await seats(st).count();
  for (let i = 0; i < count; i++) {
    const seat = seats(st).nth(i);
    for (let n = 0; n < per; n++) {
      await seat.locator('[data-test="reminder-add"]').focus();
      await st.keyboard.press("Enter");
      await modal.locator('[data-test="reminder-option"]').nth(n).click();
      await expect(modal).toHaveCount(0);
      await expect(seat.locator('[data-test="reminder"]')).toHaveCount(n + 1);
    }
  }
}

/** Each seat's token centre and its reminders' (and add button's) centres. */
async function geometry(st) {
  return seats(st).evaluateAll((lis) =>
    lis.map((li) => {
      const centre = (el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x + r.width / 2, y: r.y + r.height / 2, w: r.width };
      };
      return {
        token: centre(li.querySelector('[data-test="seat-token"]')),
        reminders: [
          ...li.querySelectorAll(
            '[data-test="reminder"], [data-test="reminder-add"]',
          ),
        ].map(centre),
      };
    }),
  );
}

for (const count of [5, 8, 12, 15, 20]) {
  test(`reminders on ${count} seats run from the token towards the centre`, async ({
    browser,
  }) => {
    test.setTimeout(150 * 1000);
    const st = await openPerson(browser, "/", {
      viewport: { width: 1400, height: 1000 },
    });
    await hostSession(st, uniqueSessionId());
    const gather = await openGather(st);
    while ((await seats(st).count()) < count) {
      const have = await seats(st).count();
      await gather.locator('[data-test="gather-add"]').click();
      await expect(seats(st)).toHaveCount(have + 1);
    }
    await closeGather(st);
    await addReminders(st, count >= 15 ? 2 : 3);
    // the add buttons show (they are only on hover otherwise)
    await st.addStyleTag({
      content: ".circle .reminder.add { opacity: 1 !important; }",
    });
    await st.mouse.move(0, 0);
    await st.waitForTimeout(500);
    if (SHOTS) {
      await st.screenshot({
        path: path.join(SHOTS, `${count}-seats.png`),
      });
    }

    const ring = await st.locator('[data-test="circle"]').boundingBox();
    const cx = ring.x + ring.width / 2;
    const cy = ring.y + ring.height / 2;
    const seatsGeometry = await geometry(st);
    seatsGeometry.forEach(({ token, reminders }, i) => {
      // the unit vector from the token towards the circle's centre
      const tx = cx - token.x;
      const ty = cy - token.y;
      const len = Math.hypot(tx, ty);
      const ux = tx / len;
      const uy = ty / len;
      let last = 0;
      // the first lane (up to three reminders) runs straight in
      reminders.slice(0, 3).forEach((r, n) => {
        const dx = r.x - token.x;
        const dy = r.y - token.y;
        const along = dx * ux + dy * uy;
        const across = Math.abs(dx * -uy + dy * ux);
        const where = `seat ${i + 1}, reminder ${n + 1}`;
        // inside the token: closer to the centre than the token is
        expect(Math.hypot(r.x - cx, r.y - cy), where).toBeLessThan(len);
        // clear of the token, each further in than the last
        expect(along, where).toBeGreaterThan(token.w / 2);
        expect(along, where).toBeGreaterThan(last);
        last = along;
        // and on the seat-to-centre line
        expect(across, where).toBeLessThan(r.w * 0.2);
      });
    });
  });
}
