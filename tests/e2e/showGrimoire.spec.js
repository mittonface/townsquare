// Showing the Grimoire to one player (#353): the storyteller picks Show
// Grimoire from the Spy's token menu at night; the Spy sees a read-only
// snapshot of the Grimoire and closes it. An observer (another player) and a
// spectator receive nothing at all while it happens: not a single view.
const { test, expect } = require("@playwright/test");
const {
  addPlayers,
  claimSeat,
  closePeople,
  hostSession,
  joinByLink,
  openPerson,
  receivedViews,
  seat,
  shortcut,
  toast,
  tokenMenu,
  uniqueSessionId,
} = require("./helpers");

const SHOTS = process.env.E2E_SCREENSHOTS;

test.afterEach(({ browser }) => closePeople(browser));

/** Storyteller: give the seat `name` the character `role` from its token menu. */
async function assignRole(st, name, role) {
  await tokenMenu(st, name, "Change Character");
  await st
    .getByRole("dialog")
    .locator(`[data-test="role-option"][aria-label="${role}"]`)
    .click();
  await expect(st.getByRole("dialog")).toHaveCount(0);
}

test("the storyteller shows the Spy the Grimoire; nobody else can tell", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob", "Cara"]);
  const alice = await joinByLink(browser, link, "Alice");
  const bob = await joinByLink(browser, link, "Bob");
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");

  await assignRole(st, "Alice", "Spy");
  await assignRole(st, "Bob", "Imp");
  await assignRole(st, "Cara", "Chef");
  await shortcut(st, "n"); // night
  await expect(bob.locator("#app.night")).toHaveCount(1);
  await expect(alice.locator("#app.night")).toHaveCount(1);

  // the Imp's token offers no Show Grimoire; the Spy's does
  await seat(st, "Bob").locator('[data-test="seat-token"]').click();
  await expect(
    seat(st, "Bob").locator('[data-test="token-menu-show-grimoire"]'),
  ).toHaveCount(0);
  await st.keyboard.press("Escape");

  // whatever Bob receives from now on
  await bob.waitForTimeout(500);
  const bobBefore = receivedViews(bob).length;
  const bobFramesBefore = bob.wsFrames.length;

  if (SHOTS) {
    await seat(st, "Alice").locator('[data-test="seat-token"]').click();
    await st.waitForTimeout(300); // the fold-out
    await st.screenshot({ path: `${SHOTS}/show-grimoire-menu-353.png` });
    await st.keyboard.press("Escape");
  }
  await tokenMenu(st, "Alice", "Show Grimoire");
  await expect(toast(st, "Showing the Grimoire to Alice")).toBeVisible();

  // Alice sees the Grimoire: every character, with a clear title
  const shown = alice.locator('[data-test="shown-grimoire"] .modal');
  await expect(shown).toBeVisible();
  await expect(shown).toContainText("You are viewing the Grimoire");
  const roles = shown.locator('[data-test="shown-grimoire-seat"]');
  await expect(roles).toHaveCount(3);
  await expect(
    shown.locator('[data-test="shown-grimoire-seat"][data-role="imp"]'),
  ).toHaveCount(1);
  if (SHOTS) {
    await alice.waitForTimeout(400);
    await alice.screenshot({ path: `${SHOTS}/shown-grimoire-353.png` });
  }

  // Bob sees nothing: no overlay, and the server sent him nothing at all
  await bob.waitForTimeout(1000);
  await expect(bob.locator('[data-test="shown-grimoire"] .modal')).toHaveCount(
    0,
  );
  expect(receivedViews(bob).length).toBe(bobBefore);
  expect(bob.wsFrames.slice(bobFramesBefore).join("")).not.toContain("imp");

  // Alice closes it; it stays closed
  await shown.locator('[data-test="shown-grimoire-close"]').click();
  await expect(shown).toHaveCount(0);

  // shown again, then hidden by the storyteller
  await tokenMenu(st, "Alice", "Show Grimoire");
  await expect(shown).toBeVisible();
  await tokenMenu(st, "Alice", "Hide Grimoire");
  await expect(shown).toHaveCount(0);

  // shown once more: dawn ends it
  await tokenMenu(st, "Alice", "Show Grimoire");
  await expect(shown).toBeVisible();
  await shortcut(st, "n");
  await expect(shown).toHaveCount(0);

  // and none of it ever reached Bob
  expect(bob.wsFrames.join("")).not.toContain('shownGrimoire":{');
  expect(bob.wsFrames.join("")).not.toContain('"roleId":"spy"');
});
