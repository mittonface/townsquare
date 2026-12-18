// The token menu (#290): a click on a seat's token opens a small menu beside
// it (Change Character, Change Alignment, Nominate Self). With one open, the
// storyteller's click on another token starts a nomination: the first seat
// nominates the second. Players only switch menus, and can't nominate.
const { test, expect } = require("@playwright/test");
const {
  addPlayers,
  claimSeat,
  hostSession,
  joinByLink,
  openPerson,
  seat,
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

const token = (page, name) =>
  seat(page, name).locator('[data-test="seat-token"]');
const menu = (page, name) =>
  seat(page, name).locator('[data-test="token-menu"]');
const vote = (page) => page.locator('[data-test="vote"]');

test("the storyteller nominates token to token, and with Nominate Self", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob", "Cara"]);
  const alice = await joinByLink(browser, link, "Alice");
  const bob = await joinByLink(browser, link, "Bob");
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");

  // Alice's token: its menu; with no character yet, no alignment to change
  await token(st, "Alice").click();
  await expect(menu(st, "Alice")).toBeVisible();
  await expect(menu(st, "Alice").getByRole("button")).toHaveText([
    "Change Character",
    "Nominate Self",
  ]);
  await expect(token(st, "Alice")).toHaveAttribute("aria-expanded", "true");
  // Change Character: the role modal, as the token's click used to open
  await menu(st, "Alice")
    .getByRole("button", { name: "Change Character" })
    .click();
  await st.locator('[data-test="role-option"].townsfolk').first().click();
  await expect(st.getByRole("dialog")).toHaveCount(0);
  await token(st, "Alice").click();
  await expect(menu(st, "Alice").getByRole("button")).toHaveText([
    "Change Character",
    "Change Alignment",
    "Nominate Self",
  ]);
  // the ability tooltip is gone while the menu is open, even on hover (#298)
  await token(st, "Alice").hover();
  await expect(seat(st, "Alice").locator(".token .ability")).toHaveCount(0);
  await expect(st.locator(".token .ability")).toHaveCount(0);
  if (SHOTS) {
    await st.waitForTimeout(300); // the fold-out
    await st.screenshot({ path: `${SHOTS}/token-menu-290.png` });
  }

  // Bob's token: Alice nominates Bob, which every player sees
  await token(st, "Bob").click();
  await expect(menu(st, "Alice")).toHaveCount(0);
  await expect(menu(st, "Bob")).toHaveCount(0);
  await expect(vote(st)).toContainText(/Alice\s+nominated\s+Bob/);
  await expect(vote(alice)).toContainText(/Alice\s+nominated\s+Bob/);
  await expect(vote(bob)).toContainText(/Alice\s+nominated\s+Bob/);

  // with the nomination open, Nominate Self isn't offered (by keyboard:
  // the vote's panel can cover a token on a small circle)
  await token(st, "Cara").press("Enter");
  await expect(menu(st, "Cara").getByRole("button")).toHaveText([
    "Change Character",
  ]);
  await st.keyboard.press("Escape");
  await expect(menu(st, "Cara")).toHaveCount(0);
  await vote(st).getByRole("button", { name: "Close" }).press("Enter");
  await expect(vote(alice)).toHaveCount(0);

  // Nominate Self
  await token(st, "Bob").click();
  await menu(st, "Bob").getByRole("button", { name: "Nominate Self" }).click();
  await expect(menu(st, "Bob")).toHaveCount(0);
  await expect(vote(alice)).toContainText(/Bob\s+nominated\s+Bob/);
});

test("a player's token menu offers no nominations", async ({ browser }) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob", "Cara"]);
  const alice = await joinByLink(browser, link, "Alice");
  await claimSeat(alice, "Alice");

  // a guess for Bob, from his token's menu
  await token(alice, "Bob").click();
  await expect(menu(alice, "Bob").getByRole("button")).toHaveText([
    "Change Character",
  ]);
  await menu(alice, "Bob")
    .getByRole("button", { name: "Change Character" })
    .click();
  await alice.locator('[data-test="role-option"].townsfolk').first().click();
  await expect(alice.getByRole("dialog")).toHaveCount(0);

  // now his alignment can be changed too, but never a nomination
  await token(alice, "Bob").click();
  await expect(menu(alice, "Bob").getByRole("button")).toHaveText([
    "Change Character",
    "Change Alignment",
  ]);
  await expect(
    alice.getByRole("button", { name: "Nominate Self" }),
  ).toHaveCount(0);
  // another token just switches menus: no nomination starts
  await token(alice, "Cara").click();
  await expect(menu(alice, "Bob")).toHaveCount(0);
  await expect(menu(alice, "Cara")).toBeVisible();
  await alice.waitForTimeout(300);
  await expect(vote(alice)).toHaveCount(0);
  await expect(vote(st)).toHaveCount(0);
  // a click elsewhere closes it
  await alice.locator('[data-test="townsquare"]').click({
    position: { x: 5, y: 5 },
  });
  await expect(menu(alice, "Cara")).toHaveCount(0);
});
