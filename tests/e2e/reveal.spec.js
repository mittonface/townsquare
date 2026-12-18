// Reveal Grimoire (#242): the storyteller ends the game from the reveal
// screen (Good or Evil won), which clears the players' own guesses and
// shows everyone the result; then reveals the characters one by one, or all
// at once. A player's browser never receives a character before it is
// revealed.
const { test, expect } = require("@playwright/test");
const {
  addPlayers,
  answerDialog,
  claimSeat,
  hostSession,
  joinByLink,
  openMenu,
  openSettings,
  openPerson,
  passOutCharacters,
  receivedViews,
  roleName,
  seat,
  tokenMenu,
  uniqueSessionId,
} = require("./helpers");

const NAMES = ["Alice", "Bob", "Cara", "Dan", "Eve"];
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

/** Every seat's character as `page` sees it ("" for none). */
async function charactersSeenBy(page) {
  const roles = {};
  for (const name of NAMES) roles[name] = await roleName(seat(page, name));
  return roles;
}

/** The character ids in every view `page` received, by seat. */
function rolesReceived(page) {
  return receivedViews(page).map((view) => ({
    ...(view.grimoire?.roles ?? {}),
    ...(view.public.revealedRoles ?? {}),
  }));
}

test("the storyteller declares the winner and reveals the characters one by one, then all", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, NAMES);
  const alice = await joinByLink(browser, link, "Alice");
  const bob = await joinByLink(browser, link, "Bob");
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");
  await passOutCharacters(st, NAMES.length);
  const roles = await charactersSeenBy(st);
  for (const name of NAMES) expect(roles[name]).not.toBe("");

  // Alice notes a guess on Cara's seat, in her own grimoire
  await tokenMenu(alice, "Cara", "Change Character");
  await alice.locator('[data-test="role-option"].townsfolk').first().click();
  await expect.poll(() => roleName(seat(alice, "Cara"))).not.toBe("");
  // and sees only her own character otherwise
  expect(await roleName(seat(alice, "Bob"))).toBe("");

  // the storyteller opens Reveal Grimoire and picks the winner
  const menu = await openMenu(st, "new-game");
  await menu.locator('[data-test="menu-item-reveal"]').click();
  const reveal = st.getByRole("dialog", { name: "Reveal Grimoire" });
  await expect(reveal).toBeVisible();
  await st.waitForTimeout(600); // the fade-in, for the screenshot
  await shot(st, "reveal-1-who-won");
  await reveal.locator('[data-test="reveal-winner-evil"]').click();
  await answerDialog(st, true);
  await expect(reveal.locator('[data-test="reveal-result"]')).toHaveText(
    "Evil wins",
  );

  // players are told who won, and their own guesses are gone
  for (const player of [alice, bob]) {
    await expect(player.locator('[data-test="game-result-winner"]')).toHaveText(
      "Evil wins!",
    );
  }
  await expect.poll(() => roleName(seat(alice, "Cara"))).toBe("");
  await shot(alice, "reveal-2-player-result");

  // one by one: Bob's character, to everyone, and nobody else's
  const bobsToken = reveal.locator(
    '[data-test="reveal-seat"][data-seat-name="Bob"]',
  );
  await shot(st, "reveal-3-storyteller-screen");
  await bobsToken.locator("button").click();
  await expect(bobsToken).toHaveAttribute("data-revealed", "true");
  await expect.poll(() => roleName(seat(alice, "Bob"))).toBe(roles.Bob);
  await expect.poll(() => roleName(seat(bob, "Bob"))).toBe(roles.Bob);
  expect(await roleName(seat(bob, "Alice"))).toBe("");
  expect(await roleName(seat(alice, "Cara"))).toBe("");
  await shot(alice, "reveal-4-one-revealed");
  // no player's browser ever received another character than Bob's (their
  // own comes as what they were told, not from the grimoire)
  const latest = receivedViews(bob).at(-1);
  const bobsSeat = latest.public.seats.find(
    (id) => latest.public.seatsById[id].occupant === latest.me.id,
  );
  for (const player of [alice, bob]) {
    for (const received of rolesReceived(player)) {
      expect(Object.keys(received)).toEqual(
        Object.keys(received).length ? [bobsSeat] : [],
      );
    }
  }

  // then all of them
  await reveal.locator('[data-test="reveal-all"]').click();
  await expect(reveal.locator('[data-test="reveal-all"]')).toBeDisabled();
  for (const player of [alice, bob]) {
    await expect.poll(() => charactersSeenBy(player)).toEqual(roles);
  }
  await shot(st, "reveal-5-storyteller-all");
  // the result banner goes away by itself
  await expect(alice.locator('[data-test="game-result-banner"]')).toHaveCount(
    0,
    { timeout: 20_000 },
  );
  await shot(alice, "reveal-6-player-all");

  // a new game hides everything again
  await reveal.getByRole("button", { name: "Close" }).click();
  const settings = await openSettings(st, "game");
  await settings.locator('[data-test="new-game"]').click();
  await answerDialog(st, true);
  for (const player of [alice, bob]) {
    await expect
      .poll(() => charactersSeenBy(player))
      .toEqual(Object.fromEntries(NAMES.map((n) => [n, ""])));
  }
});
