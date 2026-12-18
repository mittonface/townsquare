// Camera size and token size (#279): each player scales the seat cards and
// the character tokens on their own, in Settings, remembered per browser;
// the circle still fits at both ends, and the night-order badges stay small.
const { test, expect } = require("@playwright/test");
const {
  hostSession,
  openPerson,
  openGather,
  closeGather,
  openSettings,
  closeSettings,
  passOutCharacters,
  reload,
  seats,
  uniqueSessionId,
} = require("./helpers");

test.afterEach(async ({ browser }) => {
  for (const context of browser.contexts()) await context.close();
});

/** Storyteller hosting a live game with `count` empty seats. */
async function hostWithSeats(browser, count, viewport) {
  const st = await openPerson(browser, "/", { viewport });
  await hostSession(st, uniqueSessionId());
  const gather = await openGather(st);
  while ((await seats(st).count()) < count) {
    const have = await seats(st).count();
    await gather.locator('[data-test="gather-add"]').click();
    await expect(seats(st)).toHaveCount(have + 1);
  }
  await closeGather(st);
  return st;
}

/** The first seat's card and token widths, in px. */
async function firstSeatSizes(page) {
  const seat = seats(page).first();
  const card = await seat.locator(".seat-card").boundingBox();
  const token = await seat.locator('[data-test="seat-token"]').boundingBox();
  return { card: card.width, token: token.width };
}

/** Click a stepper button until it is disabled (the end of its range). */
async function stepToEnd(settings, testId) {
  const button = settings.locator(`[data-test="${testId}"]`);
  for (let i = 0; i < 20 && (await button.isEnabled()); i++) {
    await button.click();
  }
  await expect(button).toBeDisabled();
}

/** Every seat's card and token box. */
async function seatBoxes(page) {
  return seats(page).evaluateAll((lis) =>
    lis.map((li) => {
      const box = (el) => {
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, w: r.width, h: r.height };
      };
      return {
        card: box(li.querySelector(".seat-card")),
        token: box(li.querySelector('[data-test="seat-token"]')),
      };
    }),
  );
}

const overlaps = (a, b) =>
  Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x) > 1 &&
  Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y) > 1;

/** Circles (tokens) overlap: their centres closer than their radii. */
const circlesOverlap = (a, b) =>
  Math.hypot(a.x + a.w / 2 - (b.x + b.w / 2), a.y + a.h / 2 - (b.y + b.h / 2)) <
  a.w / 2 + b.w / 2 - 1;

test("camera size and token size each scale their own part, and persist across a reload", async ({
  browser,
}) => {
  const st = await hostWithSeats(browser, 5, { width: 1280, height: 720 });
  const before = await firstSeatSizes(st);

  const settings = await openSettings(st, "general");
  await expect(settings.locator('[data-test="camera-size-value"]')).toHaveText(
    "100%",
  );
  await expect(settings.locator('[data-test="token-size-value"]')).toHaveText(
    "100%",
  );

  // larger cameras: the card grows, the token (a share of the card) with it
  await settings.locator('[data-test="camera-size-up"]').click();
  await settings.locator('[data-test="camera-size-up"]').click();
  await expect(settings.locator('[data-test="camera-size-value"]')).toHaveText(
    "120%",
  );
  const bigCamera = await firstSeatSizes(st);
  expect(bigCamera.card).toBeGreaterThan(before.card * 1.15);

  // smaller tokens: the token shrinks, the card stays
  await settings.locator('[data-test="token-size-down"]').click();
  await settings.locator('[data-test="token-size-down"]').click();
  await expect(settings.locator('[data-test="token-size-value"]')).toHaveText(
    "80%",
  );
  const smallToken = await firstSeatSizes(st);
  expect(Math.abs(smallToken.card - bigCamera.card)).toBeLessThan(1);
  expect(smallToken.token / smallToken.card).toBeLessThan(
    (bigCamera.token / bigCamera.card) * 0.85,
  );
  await closeSettings(st);

  // both remembered by this browser
  await reload(st, { storyteller: true });
  await expect(seats(st)).toHaveCount(5);
  const reloaded = await firstSeatSizes(st);
  expect(Math.abs(reloaded.card - smallToken.card)).toBeLessThan(1);
  expect(Math.abs(reloaded.token - smallToken.token)).toBeLessThan(1);
  const again = await openSettings(st, "general");
  await expect(again.locator('[data-test="camera-size-value"]')).toHaveText(
    "120%",
  );
  await expect(again.locator('[data-test="token-size-value"]')).toHaveText(
    "80%",
  );
});

test("the night-order badges are small, on the token's upper edge, and scale with it", async ({
  browser,
}) => {
  const st = await hostWithSeats(browser, 5, { width: 1280, height: 720 });
  await passOutCharacters(st, 5);

  const badges = async () => {
    const all = await seats(st).evaluateAll((lis) =>
      lis.flatMap((li) => {
        const token = li
          .querySelector('[data-test="seat-token"]')
          .getBoundingClientRect();
        return [...li.querySelectorAll(".night-order em")].map((em) => {
          const r = em.getBoundingClientRect();
          return {
            ratio: r.width / token.width,
            // the badge's centre, as a share of the token's height from its top
            centreY: (r.y + r.height / 2 - token.y) / token.height,
            width: r.width,
          };
        });
      }),
    );
    expect(all.length).toBeGreaterThan(0);
    return all;
  };

  const normal = await badges();
  for (const badge of normal) {
    // much smaller than the token (they used to cover most of it)
    expect(badge.ratio).toBeLessThan(0.4);
    // on its upper edge, clear of the art in the middle and the name below
    expect(badge.centreY).toBeLessThan(0.3);
  }

  // larger tokens, larger badges, in proportion
  const settings = await openSettings(st, "general");
  await stepToEnd(settings, "token-size-up");
  await closeSettings(st);
  const large = await badges();
  expect(large[0].width).toBeGreaterThan(normal[0].width * 1.2);
  for (const badge of large) expect(badge.ratio).toBeLessThan(0.4);
});

const screens = [
  { name: "1280x720", viewport: { width: 1280, height: 720 } },
  { name: "1920x1080", viewport: { width: 1920, height: 1080 } },
];

for (const { name, viewport } of screens) {
  for (const count of [5, 15]) {
    test(`${count} seats still fit at the largest and smallest sizes on ${name}`, async ({
      browser,
    }) => {
      const st = await hostWithSeats(browser, count, viewport);
      const ring = await st.locator('[data-test="circle"]').boundingBox();

      const check = async (label) => {
        const boxes = await seatBoxes(st);
        expect(boxes).toHaveLength(count);
        for (const [i, { card, token }] of boxes.entries()) {
          const next = boxes[(i + 1) % count];
          expect(
            overlaps(card, next.card),
            `${label}: cards ${i + 1} and ${((i + 1) % count) + 1} overlap`,
          ).toBe(false);
          expect(
            circlesOverlap(token, next.token),
            `${label}: tokens ${i + 1} and ${((i + 1) % count) + 1} overlap`,
          ).toBe(false);
          // inside the board, cards and tokens alike
          for (const box of [card, token]) {
            expect(box.x, `${label}: seat ${i + 1}`).toBeGreaterThanOrEqual(
              ring.x - 1,
            );
            expect(box.y, `${label}: seat ${i + 1}`).toBeGreaterThanOrEqual(
              ring.y - 1,
            );
            expect(box.x + box.w).toBeLessThanOrEqual(ring.x + ring.width + 1);
            expect(box.y + box.h).toBeLessThanOrEqual(ring.y + ring.height + 1);
          }
        }
      };

      const settings = await openSettings(st, "general");
      await stepToEnd(settings, "camera-size-up");
      await stepToEnd(settings, "token-size-up");
      await expect(
        settings.locator('[data-test="camera-size-value"]'),
      ).toHaveText("150%");
      await expect(
        settings.locator('[data-test="token-size-value"]'),
      ).toHaveText("140%");
      await closeSettings(st);
      await check("largest");

      const small = await openSettings(st, "general");
      await stepToEnd(small, "camera-size-down");
      await stepToEnd(small, "token-size-down");
      await expect(small.locator('[data-test="camera-size-value"]')).toHaveText(
        "60%",
      );
      await expect(small.locator('[data-test="token-size-value"]')).toHaveText(
        "60%",
      );
      await closeSettings(st);
      await check("smallest");
    });
  }
}
