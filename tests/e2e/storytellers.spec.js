// Co-storytellers (ADR 0001 section 3): inviting a player to storytell, and
// claiming the role once the storyteller has gone. The e2e server's grace
// period is short (STORYTELLER_GRACE_MS in playwright.config.js). And a
// storyteller's own raised hand (#277).
const { test, expect } = require("@playwright/test");
const {
  addPlayers,
  answerDialog,
  claimSeat,
  closeMenu,
  expectConnected,
  hostSession,
  joinByLink,
  openMenu,
  openSettings,
  closeSettings,
  openPerson,
  passOutCharacters,
  roleName,
  seat,
  seatMenu,
  sessionIndicator,
  uniqueSessionId,
} = require("./helpers");

const NAMES = ["Alice", "Bob", "Carol", "Dave", "Eve"];

/** ST hosts and passes out characters; Alice and Bob sit in their seats. */
async function setupGame(browser) {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, NAMES);
  const alice = await joinByLink(browser, link, "Alice");
  const bob = await joinByLink(browser, link, "Bob");
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");
  await passOutCharacters(st, NAMES.length);
  return { st, alice, bob };
}

/** Every seat's character as `page` sees it. */
async function charactersSeenBy(page) {
  const roles = {};
  for (const name of NAMES) roles[name] = await roleName(seat(page, name));
  return roles;
}

/** `page` sees the whole grimoire: the same characters as `roles`. */
async function expectGrimoire(page, roles) {
  await expect.poll(() => charactersSeenBy(page)).toEqual(roles);
}

/** `page` sees no character on anyone's seat but `own`. */
async function expectNoGrimoire(page, own) {
  for (const name of NAMES.filter((n) => n !== own)) {
    expect(await roleName(seat(page, name)), `${name}'s character`).toBe("");
  }
}

function toast(page, text) {
  return page.locator('[data-test="toast"]', { hasText: text });
}

test.afterEach(async ({ browser }) => {
  const pages = browser.contexts().flatMap((context) => context.pages());
  const nativeDialogs = pages.flatMap((page) => page.nativeDialogs || []);
  const pageErrors = pages.flatMap((page) => page.pageErrors || []);
  for (const context of browser.contexts()) await context.close();
  expect(nativeDialogs, "the app must not use native dialogs").toEqual([]);
  expect(pageErrors, "no uncaught errors").toEqual([]);
});

test("the storyteller invites a player to co-storytell, then steps down", async ({
  browser,
}) => {
  const { st, alice, bob } = await setupGame(browser);
  const roles = await charactersSeenBy(st);
  for (const name of NAMES) expect(roles[name]).not.toBe("");

  // ST invites Alice from her seat; only Alice is asked
  await seatMenu(st, "Alice", "Invite as co-storyteller");
  const request = alice.locator('[data-test="promotion-request"]');
  await expect(request).toContainText(
    "Storyteller invites you to be a co-storyteller",
  );
  await expect(bob.locator('[data-test="promotion-request"]')).toHaveCount(0);

  // Alice accepts: she leaves her seat and sees the whole grimoire
  await request.locator('[data-test="promotion-accept"]').click();
  await expect(request).toHaveCount(0);
  await expectConnected(alice, { storyteller: true });
  for (const page of [st, alice, bob]) {
    await expect(toast(page, "Alice is now a storyteller")).toBeVisible();
  }
  await expect(
    seat(st, "Alice").locator('[data-test="seat-claimed"]'),
  ).toHaveCount(0);
  await expectGrimoire(alice, roles);
  await expectGrimoire(st, roles);

  // the original storyteller steps down from the menu
  const settings = await openSettings(st, "game");
  await expect(settings.locator('[data-test="storyteller"]')).toHaveCount(2);
  await closeSettings(st);
  const menu = await openMenu(st, "new-game");
  await menu.locator('[data-test="menu-item-step-down"]').click();
  await answerDialog(st, true);
  await expectConnected(st, { storyteller: false });
  await expectNoGrimoire(st, null);

  // Alice runs the game on her own now; Bob still sees only his own
  await expectGrimoire(alice, roles);
  await expectNoGrimoire(bob, "Bob");
  await expect(sessionIndicator(alice)).toHaveAttribute(
    "data-role",
    "storyteller",
  );
});

test("the storyteller leaves; after the grace period a player claims the role", async ({
  browser,
}) => {
  const { st, alice, bob } = await setupGame(browser);
  const roles = await charactersSeenBy(st);

  // the storyteller's browser goes away
  await st.context().close();

  // after the grace period everyone is offered the role
  const offer = (page) => page.locator('[data-test="storyteller-claim"]');
  for (const page of [alice, bob]) {
    await expect(offer(page)).toContainText(
      "The storyteller has left. Claim the storyteller role?",
    );
  }

  // the first click claims it: Alice leaves her seat and sees the grimoire
  await offer(alice).locator('[data-test="storyteller-claim-button"]').click();
  await expectConnected(alice, { storyteller: true });
  for (const page of [alice, bob]) {
    await expect(
      toast(page, "Alice claimed the storyteller role"),
    ).toBeVisible();
    await expect(offer(page)).toHaveCount(0);
  }
  await expectGrimoire(alice, roles);
  await expect(
    seat(alice, "Alice").locator('[data-test="seat-claimed"]'),
  ).toHaveCount(0);
  await expectNoGrimoire(bob, "Bob");
});

test("the storyteller raises their hand with Space; everyone sees it on their tile until hands are lowered (#277)", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice"]);
  const alice = await joinByLink(browser, link, "Alice");
  await claimSeat(alice, "Alice");
  const tile = (page) => page.locator('[data-test="storyteller-tile"]');
  const hand = (page) => tile(page).locator('[data-test="storyteller-hand"]');
  await expect(tile(alice)).toHaveAttribute("data-hand", "down");
  await expect(hand(alice)).toHaveCount(0);

  // Space, with nothing focused that Space would press
  await st.locator("#app").press("Space");
  for (const page of [st, alice]) {
    await expect(tile(page)).toHaveAttribute("data-hand", "up");
    await expect(hand(page)).toBeVisible();
  }
  // the menu row shows it pressed; it isn't Alice's seat's hand
  const menu = await openMenu(st, "during-game");
  const row = menu.locator('[data-test="menu-item-raise-hand"]');
  await expect(row).toHaveAttribute("aria-pressed", "true");
  await expect(row).toContainText("Lower Hand");
  await closeMenu(st);
  await expect(seat(alice, "Alice")).toHaveAttribute("data-hand", "down");
  if (process.env.E2E_SCREENSHOTS) {
    await alice.screenshot({
      path: `${process.env.E2E_SCREENSHOTS}/storyteller-hand-player-view.png`,
    });
  }

  // Lower All Hands lowers the storyteller's too
  const settings = await openSettings(st, "game");
  await settings.locator('[data-test="lower-all-hands"]').click();
  for (const page of [st, alice]) {
    await expect(tile(page)).toHaveAttribute("data-hand", "down");
    await expect(hand(page)).toHaveCount(0);
  }
});
