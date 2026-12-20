// Night wakes (#389): at night the storyteller wakes Alice from her token
// menu with "This is the Demon" and Bob's seat; Alice sees "The Storyteller
// woke you" and answers; the storyteller reads the answer in the night log.
// Bob, another player, receives nothing at all while it happens: not a
// single view.
const { test, expect } = require("@playwright/test");
const {
  addPlayers,
  claimSeat,
  closePeople,
  hostSession,
  joinByLink,
  openPerson,
  receivedViews,
  shortcut,
  toast,
  tokenMenu,
  uniqueSessionId,
} = require("./helpers");

const SHOTS = process.env.E2E_SCREENSHOTS;

test.afterEach(({ browser }) => closePeople(browser));

test("the storyteller wakes a player on screen; nobody else can tell", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob", "Cara"]);
  const alice = await joinByLink(browser, link, "Alice");
  const bob = await joinByLink(browser, link, "Bob");
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");
  await shortcut(st, "n"); // night
  await expect(bob.locator("#app.night")).toHaveCount(1);
  await expect(alice.locator("#app.night")).toHaveCount(1);

  // whatever Bob receives from now on
  await bob.waitForTimeout(500);
  const bobBefore = receivedViews(bob).length;
  const bobFramesBefore = bob.wsFrames.length;

  // the storyteller builds the message in the Wake panel
  await tokenMenu(st, "Alice", "Wake player");
  const panel = st.locator('[data-test="wake-panel"] .modal');
  await expect(panel).toBeVisible();
  await expect(panel.locator('[data-test="wake-recipients"]')).toHaveText(
    "Alice",
  );
  await panel.locator('[data-test="wake-add-card-thisIsDemon"]').click();
  await panel.locator('[data-test="wake-add-player"]').click();
  await panel
    .locator('[data-test="wake-picker-option"]', { hasText: "Bob" })
    .click();
  await panel.locator('[data-test="wake-picker-done"]').click();
  await expect(
    panel.locator('[data-test="wake-message"] [data-test="wake-chip"]'),
  ).toHaveCount(2);
  if (SHOTS) {
    await st.waitForTimeout(300);
    await st.screenshot({ path: `${SHOTS}/wake-panel-389.png` });
  }
  await panel.locator('[data-test="wake-send"]').click();
  await expect(panel.locator('[data-test="wake-log-entry"]')).toHaveAttribute(
    "data-status",
    "waiting",
  );

  // Alice is woken: the message, and her answers
  const overlay = alice.locator('[data-test="wake-overlay"]');
  await expect(overlay).toBeVisible();
  await expect(overlay).toContainText("The Storyteller woke you");
  await expect(overlay.locator('[data-test="wake-received"]')).toContainText(
    "This is the Demon",
  );
  await expect(overlay.locator('[data-test="wake-received"]')).toContainText(
    "Bob",
  );
  if (SHOTS) {
    await alice.waitForTimeout(300);
    await alice.screenshot({ path: `${SHOTS}/wake-overlay-389.png` });
  }
  await overlay.locator('[data-test="wake-answer-yes"]').click();
  await expect(overlay).toHaveCount(0);

  // the storyteller reads it in the night log, and a toast says so
  await expect(toast(st, "Alice answered: Yes")).toBeVisible();
  await expect(panel.locator('[data-test="wake-log-entry"]')).toHaveAttribute(
    "data-status",
    "answered",
  );
  if (SHOTS) {
    await st.waitForTimeout(300);
    await st.screenshot({ path: `${SHOTS}/wake-log-389.png` });
  }

  // Bob saw nothing, and the server sent him nothing at all
  await bob.waitForTimeout(1000);
  await expect(bob.locator('[data-test="wake-overlay"]')).toHaveCount(0);
  expect(receivedViews(bob).length).toBe(bobBefore);
  const bobFrames = bob.wsFrames.slice(bobFramesBefore).join("");
  expect(bobFrames).not.toContain("thisIsDemon");
  expect(bob.wsFrames.join("")).not.toContain('"wakes":[{');
});
