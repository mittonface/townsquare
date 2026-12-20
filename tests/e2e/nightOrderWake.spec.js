// Waking from the night order (#397): the storyteller's night order panel has
// a Wake entry per character in play, opening the Wake panel for its seats.
const { test, expect } = require("@playwright/test");
const {
  addPlayers,
  claimSeat,
  joinByLink,
  hostSession,
  openPerson,
  seat,
  uniqueSessionId,
  closePeople,
} = require("./helpers");

const SHOTS = process.env.E2E_SCREENSHOTS;

test.afterEach(({ browser }) => closePeople(browser));

test("the storyteller wakes a character's player from the night order", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob"]);
  const alice = await joinByLink(browser, link, "Alice");
  await claimSeat(alice, "Alice");
  await seat(st, "Alice").locator('[data-test="seat-token"]').click();
  await seat(st, "Alice")
    .locator('[data-test="token-menu"]')
    .getByRole("button", { name: "Change Character" })
    .click();
  await st.locator('[data-test="role-option"].townsfolk').first().click();

  await st.locator('[data-test="right-tab"][data-panel="firstNight"]').click();
  const wake = st.locator('[data-test="night-order-wake"]');
  await expect(wake).toHaveCount(1);
  await wake.click();
  await expect(st.locator('[data-test="wake-panel"]')).toBeVisible();
  await expect(st.locator('[data-test="wake-recipients"]')).toHaveText("Alice");
  if (SHOTS) await st.screenshot({ path: `${SHOTS}/night-order-wake-397.png` });
});
