// Show Town Square (#243): T (or the menu's During Game row) shows the town
// square as everyone sees it, the storyteller's grimoire or a player's own
// guesses hidden, with a card of the counts anyone may know over it; T
// again, the card's button, or Escape returns. Only in that browser.
const { test, expect } = require("@playwright/test");
const {
  addPlayers,
  claimSeat,
  closeMenu,
  hostSession,
  joinByLink,
  openMenu,
  openPerson,
  passOutCharacters,
  roleName,
  seat,
  shortcut,
  uniqueSessionId,
} = require("./helpers");

const SHOTS = process.env.E2E_SCREENSHOTS;
const NAMES = ["Alice", "Bob", "Cara", "Dan", "Eve", "Finn", "Gus", "Hal"];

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

/** Whether the seat's token is turned face down (the town square view). */
function faceDown(page, name) {
  return seat(page, name)
    .locator('[data-test="seat-token"]')
    .evaluate((el) => new DOMMatrix(getComputedStyle(el).transform).m11 < 0);
}

/** The card's counts, by name. */
async function cardCounts(page) {
  const card = page.locator('[data-test="town-square-card"]');
  const counts = {};
  for (const name of [
    "players",
    "alive",
    "townsfolk",
    "outsider",
    "minion",
    "demon",
  ]) {
    counts[name] = await card
      .locator(`[data-test="town-square-${name}"]`)
      .innerText();
  }
  return counts;
}

const EIGHT_ONE_DEAD = {
  players: "8",
  alive: "7",
  townsfolk: "5",
  outsider: "1",
  minion: "1",
  demon: "1",
};

test("T shows the town square with its counts, for the storyteller and a player", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, NAMES);
  const alice = await joinByLink(browser, link, "Alice");
  await claimSeat(alice, "Alice");
  await passOutCharacters(st, NAMES.length);
  await closeMenu(st);
  // Hal dies
  const shroud = seat(st, "Hal").locator('[data-test="seat-shroud"]');
  await shroud.focus();
  await st.keyboard.press(" ");
  await expect(shroud).toHaveAccessibleName(/Hal is dead/);
  // Alice notes a guess on Cara's seat, in her own grimoire
  await seat(alice, "Cara").locator('[data-test="seat-token"]').click();
  await alice.locator('[data-test="role-option"].townsfolk').first().click();
  await expect.poll(() => roleName(seat(alice, "Cara"))).not.toBe("");

  // the storyteller: T hides the grimoire and shows the card
  const square = st.locator('[data-test="townsquare"]');
  const card = st.locator('[data-test="town-square-card"]');
  await expect(card).toHaveCount(0);
  expect(await faceDown(st, "Bob")).toBe(false);
  await shortcut(st, "t");
  await expect(square).toHaveAttribute("data-grimoire", "hidden");
  await expect(card).toBeVisible();
  expect(await cardCounts(st)).toEqual(EIGHT_ONE_DEAD);
  await expect.poll(() => faceDown(st, "Bob")).toBe(true);
  // focus is on the card's button
  const back = card.locator('[data-test="town-square-return"]');
  await expect(back).toBeFocused();
  await expect(back).toHaveText("Return to Grimoire (Shortcut: T)");
  await st.waitForTimeout(400); // the flips and fade-in, for the screenshot
  await shot(st, "town-square-storyteller");
  // only this browser: Alice's view hasn't changed
  await expect(alice.locator('[data-test="townsquare"]')).toHaveAttribute(
    "data-grimoire",
    "shown",
  );
  // T again returns
  await shortcut(st, "t");
  await expect(card).toHaveCount(0);
  await expect(square).toHaveAttribute("data-grimoire", "shown");
  await expect.poll(() => faceDown(st, "Bob")).toBe(false);

  // a player, from the menu row: her guesses are hidden
  const menu = await openMenu(alice, "during-game");
  const row = menu.locator('[data-test="menu-item-town-square"]');
  await row.click();
  const aliceCard = alice.locator('[data-test="town-square-card"]');
  await expect(aliceCard).toBeVisible();
  await expect(row).toHaveAttribute("aria-pressed", "true");
  expect(await cardCounts(alice)).toEqual(EIGHT_ONE_DEAD);
  await expect.poll(() => faceDown(alice, "Cara")).toBe(true);
  await expect.poll(() => faceDown(alice, "Alice")).toBe(true);
  // the card shows nothing secret: no character names
  await expect(aliceCard).not.toContainText(await roleName(seat(st, "Alice")));
  await closeMenu(alice);
  await alice.waitForTimeout(600);
  await shot(alice, "town-square-player");
  // its button returns
  await aliceCard.locator('[data-test="town-square-return"]').click();
  await expect(aliceCard).toHaveCount(0);
  await expect.poll(() => faceDown(alice, "Cara")).toBe(false);

  // T, then Escape, returns too
  await shortcut(alice, "T");
  await expect(aliceCard).toBeVisible();
  await alice.keyboard.press("Escape");
  await expect(aliceCard).toHaveCount(0);
  await expect(alice.locator('[data-test="townsquare"]')).toHaveAttribute(
    "data-grimoire",
    "shown",
  );
});

test("the card appears without motion when reduced motion is asked for", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob"]);
  await st.emulateMedia({ reducedMotion: "reduce" });
  // a few frames after T the card is fully there: no fade
  const opacity = await st.evaluate(async () => {
    document
      .getElementById("app")
      .dispatchEvent(new KeyboardEvent("keyup", { key: "t", bubbles: true }));
    for (let i = 0; i < 3; i++) {
      await new Promise((resolve) => requestAnimationFrame(resolve));
    }
    const el = document.querySelector('[data-test="town-square-card"]');
    return el ? getComputedStyle(el).opacity : null;
  });
  expect(opacity).toBe("1");
  const card = st.locator('[data-test="town-square-card"]');
  await expect(card).toBeVisible();
  // fewer than five players: only the players and the living
  await expect(card.locator('[data-test="town-square-players"]')).toHaveText(
    "2",
  );
  await expect(card.locator('[data-test="town-square-townsfolk"]')).toHaveCount(
    0,
  );
});
