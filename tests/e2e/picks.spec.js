// The pick vote (#355, #358): one "pick a player with a countdown" mechanism
// for the Boomdandy's pointing vote (started from the Boomdandy's token menu)
// and the Fiddler's pick-a-winner vote (from the Fiddler's NPC token menu,
// then two clicked contenders). Picks are public and live; they lock when the
// 10 to 1 countdown ends, and the storyteller resolves the result.
const { test, expect } = require("@playwright/test");
const {
  addPlayers,
  claimSeat,
  closePeople,
  hostSession,
  joinByLink,
  openPerson,
  seat,
  shortcut,
  tokenMenu,
  uniqueSessionId,
} = require("./helpers");

const SHOTS = process.env.E2E_SCREENSHOTS;

test.afterEach(({ browser }) => closePeople(browser));

/** A screenshot for the PR, with the page in front (its transitions run). */
async function shot(page, name) {
  if (!SHOTS) return;
  await page.bringToFront();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

const panel = (page) => page.locator('[data-test="pick-vote"]');
const pickButton = (page, name) =>
  seat(page, name).locator('[data-test="pick-button"]');
const count = (page, name) =>
  seat(page, name).locator('[data-test="pick-count"]');

/** Load a custom script with the Boomdandy (an experimental Minion). */
async function loadBoomdandyScript(st) {
  await shortcut(st, "2");
  const modal = st.getByRole("dialog");
  await modal.locator('[data-test="edition-custom"]').click();
  await modal.locator('input[type="file"]').setInputFiles({
    name: "boomdandy.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify([
        { id: "_meta", name: "Pick test" },
        "washerwoman",
        "chef",
        "boomdandy",
        "imp",
      ]),
    ),
  });
  await expect(modal).toHaveCount(0);
}

test("the Boomdandy vote: pointing live, a 10 to 1 countdown, then locked", async ({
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
  await loadBoomdandyScript(st);

  // Bob is the Boomdandy: only his token offers the vote
  await tokenMenu(st, "Bob", "Change Character");
  await st
    .getByRole("dialog")
    .locator('[data-test="role-option"][aria-label="Boomdandy"]')
    .click();
  await seat(st, "Alice").locator('[data-test="seat-token"]').click();
  await expect(
    seat(st, "Alice").locator('[data-test="token-menu-boomdandy-vote"]'),
  ).toHaveCount(0);
  await st.keyboard.press("Escape");
  await seat(st, "Bob").locator('[data-test="seat-token"]').click();
  await shot(st, "boomdandy-token-menu");
  await seat(st, "Bob")
    .getByRole("button", { name: "Start Boomdandy vote" })
    .click();

  // everyone sees it, counting down
  for (const page of [st, alice, bob]) {
    await expect(panel(page)).toContainText("Boomdandy vote");
    await expect(
      panel(page).locator('[data-test="pick-countdown"]'),
    ).toBeVisible();
  }
  // the storyteller doesn't point
  await expect(st.locator('[data-test="pick-button"]')).toHaveCount(0);

  // Alice and Bob point at Cara; everyone sees it live
  // by keyboard: the panel in the middle can cover a seat on a small circle
  await pickButton(alice, "Cara").press("Enter");
  await pickButton(bob, "Alice").press("Enter");
  await pickButton(bob, "Cara").press("Enter"); // changed their mind
  await expect(count(st, "Cara")).toHaveText("2");
  await expect(count(alice, "Alice")).toHaveCount(0); // nobody: no badge
  await expect(st.locator('[data-test="pick-arrow"]')).toHaveCount(2);
  await expect(pickButton(alice, "Cara")).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await shot(st, "boomdandy-counting");

  // the countdown ends: locked, with the result, for everyone
  for (const page of [st, alice, bob]) {
    await expect(panel(page).locator('[data-test="pick-result"]')).toHaveText(
      "Most pointed at: Cara (2)",
      { timeout: 15_000 },
    );
  }
  await expect(panel(alice).locator('[data-test="pick-locked"]')).toBeVisible();
  await expect(alice.locator('[data-test="pick-button"]')).toHaveCount(0);
  await shot(alice, "boomdandy-locked");

  // the app kills nobody: the storyteller resolves it, then closes it
  await expect(seat(st, "Cara").locator(".player")).not.toHaveClass(/dead/);
  await panel(st).getByRole("button", { name: "Close" }).click();
  await expect(panel(alice)).toHaveCount(0);
});

test("the Fiddler vote: two contenders from the NPC menu, then a winner", async ({
  browser,
}) => {
  test.setTimeout(90_000);
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob", "Cara"]);
  const alice = await joinByLink(browser, link, "Alice");
  const cara = await joinByLink(browser, link, "Cara");
  await claimSeat(alice, "Alice");
  await claimSeat(cara, "Cara");

  // the Fiddler, added from the NPCs panel
  await st.locator('[data-panel="npcs"]').click();
  await st.locator('[data-test="npcs-add"]').click();
  await st.getByRole("dialog").locator(".token.fiddler").click();
  await expect(st.getByRole("dialog")).toHaveCount(0);
  const fiddler = st.locator('[data-test="npc"][data-role="fiddler"]');
  await expect(fiddler).toBeVisible();

  // its token's menu, then the two contenders on the town square
  await fiddler.locator('[data-test="npc-token"]').click();
  await expect(
    st.locator('[data-test="npc-menu"]').getByRole("button"),
  ).toHaveText(["Start Fiddler vote", "Remove"]);
  await shot(st, "fiddler-npc-menu");
  await st.getByRole("button", { name: "Start Fiddler vote" }).click();
  await expect(panel(st).locator('[data-test="pick-setup"]')).toContainText(
    "0 of 2",
  );
  await seat(st, "Alice")
    .locator('[data-test="pick-contender"]')
    .press("Enter");
  await expect(panel(st).locator('[data-test="pick-setup"]')).toContainText(
    "1 of 2",
  );
  await shot(st, "fiddler-contenders");
  await seat(st, "Bob").locator('[data-test="pick-contender"]').press("Enter");

  // everyone chooses between Alice and Bob; Cara's seat can't be picked
  await expect(panel(cara)).toContainText("Fiddler vote");
  await expect(panel(cara).locator('[data-test="pick-candidate"]')).toHaveCount(
    2,
  );
  await expect(pickButton(cara, "Cara")).toHaveCount(0);
  await panel(cara).getByRole("button", { name: "Bob" }).click();
  await pickButton(alice, "Bob").press("Enter"); // a contender picks too
  await expect(count(st, "Bob")).toHaveText("2");
  await shot(cara, "fiddler-counting");

  for (const page of [st, alice, cara]) {
    await expect(panel(page).locator('[data-test="pick-result"]')).toHaveText(
      "Bob wins (2 votes)",
      { timeout: 15_000 },
    );
  }
  await shot(st, "fiddler-locked");

  // the storyteller declares the result; the Fiddler shows it was used
  await panel(st).getByRole("button", { name: "Close" }).click();
  await expect(panel(cara)).toHaveCount(0);
  await expect(fiddler.locator('[data-test="npc-used"]')).toBeVisible();
  await expect(st.locator('[data-test="game-result"]')).toHaveCount(0);
});
