// The God of Ug's Ug hat (#359): the storyteller gives it from the God of
// Ug's NPC token menu (then a seat) or a seat's token menu, passes it, and
// takes it off. Everyone sees it on the wearer's seat, and the wearer votes
// twice.
const { test, expect } = require("@playwright/test");
const {
  addPlayers,
  claimSeat,
  closePeople,
  hostSession,
  joinByLink,
  openPerson,
  seat,
  seatMenu,
  tokenMenu,
  uniqueSessionId,
} = require("./helpers");

const SHOTS = process.env.E2E_SCREENSHOTS;

test.afterEach(({ browser }) => closePeople(browser));

async function shot(page, name) {
  if (!SHOTS) return;
  await page.bringToFront();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

const hat = (page, name) =>
  seat(page, name).locator('[data-test="seat-ug-hat"]');

test("the Ug hat: given, passed and taken off, seen by all, two votes", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob", "Cara"]);
  const alice = await joinByLink(browser, link, "Alice");
  const bob = await joinByLink(browser, link, "Bob");
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");
  const everyone = [st, alice, bob];

  // the God of Ug, added from the NPCs panel
  await st.locator('[data-panel="npcs"]').click();
  await st.locator('[data-test="npcs-add"]').click();
  await st.getByRole("dialog").getByText("Loric", { exact: true }).click();
  await st.getByRole("dialog").locator(".token.godofug").click();
  await expect(st.getByRole("dialog")).toHaveCount(0);
  const ug = st.locator('[data-test="npc"][data-role="godofug"]');
  await expect(ug).toBeVisible();

  // its token menu: Give the Ug hat, then a click on Alice's token
  await ug.locator('[data-test="npc-token"]').click();
  await shot(st, "ug-npc-menu");
  await st.getByRole("button", { name: "Give Ug hat" }).click();
  await expect(st.locator('[data-test="seat-pick"]')).toBeVisible();
  await shot(st, "ug-seat-pick");
  await seat(st, "Alice").locator('[data-test="seat-token"]').click();
  await expect(st.locator('[data-test="seat-pick"]')).toHaveCount(0);
  for (const page of everyone) {
    await expect(hat(page, "Alice")).toBeVisible();
    await expect(hat(page, "Bob")).toHaveCount(0);
  }
  await shot(alice, "ug-hat-player-view");

  // passed from Bob's token menu
  await tokenMenu(st, "Bob", "Give the Ug hat");
  for (const page of everyone) {
    await expect(hat(page, "Bob")).toBeVisible();
    await expect(hat(page, "Alice")).toHaveCount(0);
  }
  await shot(st, "ug-hat-storyteller-view");

  // Bob votes twice
  const panel = (page) => page.locator('[data-test="vote"]');
  await seatMenu(st, "Cara", "Nomination");
  await seat(st, "Alice").locator('[data-test="seat-nominate"]').click();
  await expect(panel(bob).locator('[data-test="vote-count-2"]')).toBeVisible();
  await expect(panel(alice).locator('[data-test="vote-count-2"]')).toHaveCount(
    0,
  );
  await panel(bob).locator('[data-test="vote-count-2"]').click();
  await expect(panel(st)).toContainText(/2 votes\s+in favor/);
  await shot(bob, "ug-hat-two-votes");
  await panel(st).getByText("Close", { exact: true }).click();
  await expect(panel(st)).toHaveCount(0);

  // taken off from the wearer's token menu
  await tokenMenu(st, "Bob", "Take off the Ug hat");
  for (const page of everyone) await expect(hat(page, "Bob")).toHaveCount(0);
});
