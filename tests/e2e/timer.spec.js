// The storytellers' timer (#245): a storyteller sets a countdown from the
// menu; everyone sees it at the top of the screen, counted against the
// server's clock (so a browser whose clock is wrong agrees, and a reload
// picks it up again), and at zero everyone sees and hears "Time's up".
const { test, expect } = require("@playwright/test");
const {
  addPlayers,
  claimSeat,
  closeMenu,
  hostSession,
  joinByLink,
  openMenu,
  openPerson,
  reload,
  uniqueSessionId,
} = require("./helpers");

const SHOTS = process.env.E2E_SCREENSHOTS;

test.afterEach(async ({ browser }) => {
  const pages = browser.contexts().flatMap((context) => context.pages());
  const nativeDialogs = pages.flatMap((page) => page.nativeDialogs || []);
  const pageErrors = pages.flatMap((page) => page.pageErrors || []);
  for (const context of browser.contexts()) await context.close();
  expect(nativeDialogs, "the app must not use native dialogs").toEqual([]);
  expect(pageErrors, "no uncaught errors").toEqual([]);
});

/** Save a screenshot when E2E_SCREENSHOTS names a directory. */
async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** Seconds left on `page`'s countdown. */
async function secondsLeft(page) {
  const text = await page.locator('[data-test="game-timer-time"]').innerText();
  const [m, s] = text.split(":").map(Number);
  return m * 60 + s;
}

// Bob's clock is five minutes fast: only the offset to the server's clock
// keeps his countdown right
const FAST_CLOCK = () => {
  const realNow = Date.now;
  Date.now = () => realNow() + 5 * 60_000;
};

test("a storyteller's timer counts down for everyone and rings at zero", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob", "Cara", "Dan", "Eve"]);
  const alice = await joinByLink(browser, link, "Alice");
  const bob = await joinByLink(browser, link, "Bob", {
    initScript: FAST_CLOCK,
  });
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");
  await bob.emulateMedia({ reducedMotion: "reduce" });

  // players have no way to set one
  const playerMenu = await openMenu(alice, "grimoire");
  await expect(playerMenu.locator('[data-test="menu-set-timer"]')).toHaveCount(
    0,
  );
  await closeMenu(alice);

  // the storyteller sets 0:12 in the dialog
  const menu = await openMenu(st, "grimoire");
  await menu.locator('[data-test="menu-set-timer"]').click();
  const dialog = st.getByRole("dialog", { name: "Set Timer" });
  await expect(dialog).toBeVisible();
  await dialog.locator('[data-test="timer-minutes"]').fill("0");
  await dialog.locator('[data-test="timer-seconds"]').fill("12");
  await st.waitForTimeout(600); // the fade-in, for the screenshot
  await shot(st, "timer-1-dialog");
  await dialog.locator('[data-test="timer-start"]').click();
  await expect(dialog).toBeHidden();

  // everyone counts down together, Bob's fast clock notwithstanding
  for (const page of [st, alice, bob]) {
    await expect(page.locator('[data-test="game-timer-time"]')).toBeVisible();
  }
  const left = await Promise.all([st, alice, bob].map(secondsLeft));
  for (const s of left) expect(s).toBeGreaterThan(5);
  expect(Math.max(...left) - Math.min(...left)).toBeLessThanOrEqual(1);
  await shot(alice, "timer-2-player-countdown");

  // only storytellers can cancel it from the countdown
  await expect(st.locator('[data-test="game-timer-cancel"]')).toBeVisible();
  await expect(alice.locator('[data-test="game-timer-cancel"]')).toHaveCount(0);

  // a reload picks the same countdown up again
  await reload(alice, { storyteller: false });
  await expect(alice.locator('[data-test="game-timer-time"]')).toBeVisible();
  const [afterReload, stNow] = await Promise.all([
    secondsLeft(alice),
    secondsLeft(st),
  ]);
  expect(Math.abs(afterReload - stNow)).toBeLessThanOrEqual(1);

  // zero: everyone sees "Time's up!" and hears the bell
  for (const page of [st, alice, bob]) {
    const up = page.locator('[data-test="game-timer-up"]');
    await expect(up).toHaveText("Time's up!", { timeout: 20_000 });
    await expect(up).toHaveAttribute("data-chimed", "true");
  }
  await shot(alice, "timer-3-times-up");
  // the pulse respects prefers-reduced-motion
  const animation = (page) =>
    page
      .locator('[data-test="game-timer"]')
      .evaluate((el) => getComputedStyle(el).animationName);
  expect(await animation(bob)).toBe("none");
  expect(await animation(alice)).not.toBe("none");
  // and it goes away by itself
  await expect(alice.locator('[data-test="game-timer"]')).toHaveCount(0, {
    timeout: 15_000,
  });

  // a new timer, cancelled: gone for everyone
  await openMenu(st, "grimoire");
  await st.locator('[data-test="menu-set-timer"]').click();
  await st.locator('[data-test="timer-preset-300"]').click();
  await expect(alice.locator('[data-test="game-timer-time"]')).toHaveText(
    /^[45]:\d\d$/,
  );
  // (the open menu can cover the countdown at the bottom right)
  await closeMenu(st);
  await st.locator('[data-test="game-timer-cancel"]').click();
  for (const page of [st, alice, bob]) {
    await expect(page.locator('[data-test="game-timer"]')).toHaveCount(0);
  }
});
