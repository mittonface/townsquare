// The wifi icon opens the session-info panel (#312): the session id, the
// connection and the people in the game, with Leave session at the bottom.
// Players never see spectators there; storytellers do.
const { test, expect } = require("@playwright/test");
const {
  answerDialog,
  addPlayers,
  claimSeat,
  closeMenu,
  expectConnected,
  hostSession,
  joinByLink,
  openMenu,
  openPerson,
  seatMenu,
  sessionIndicator,
  uniqueSessionId,
  closePeople,
} = require("./helpers");

test.afterEach(({ browser }) => closePeople(browser));

function sessionInfo(page) {
  return page.locator('[data-test="session-info"]');
}

async function openSessionInfo(page) {
  await sessionIndicator(page).click();
  await expect(sessionIndicator(page)).toHaveAttribute("aria-expanded", "true");
  await expect(sessionInfo(page)).toBeVisible();
  return sessionInfo(page);
}

/** The listed people, as "name (group)". */
async function people(panel) {
  return panel
    .locator('[data-test="session-info-person"]')
    .evaluateAll((items) =>
      items.map(
        (li) => `${li.querySelector(".name").textContent} (${li.dataset.kind})`,
      ),
    );
}

test("the wifi icon shows the session and its people, players never the spectators, and leaves from there", async ({
  browser,
}) => {
  const sessionId = uniqueSessionId();
  const st = await openPerson(browser);
  const link = await hostSession(st, sessionId);
  await addPlayers(st, ["Alice", "Eve"]);
  const alice = await joinByLink(browser, link, "Alice");
  const eve = await joinByLink(browser, link, "Eve");
  await claimSeat(alice, "Alice");
  await claimSeat(eve, "Eve");

  // Eve becomes a co-storyteller, then steps down: a spectator
  await seatMenu(st, "Eve", "Invite as co-storyteller");
  await eve.locator('[data-test="promotion-accept"]').click();
  await expectConnected(eve, { storyteller: true });
  const menu = await openMenu(eve, "new-game");
  await menu.locator('[data-test="menu-item-step-down"]').click();
  await answerDialog(eve, true);
  await expectConnected(eve, { storyteller: false });
  await closeMenu(eve);

  // the storyteller sees everyone, the spectator included
  const stPanel = await openSessionInfo(st);
  await expect(stPanel.locator('[data-test="session-info-id"]')).toHaveText(
    sessionId,
  );
  await expect(
    stPanel.locator('[data-test="session-info-connection"]'),
  ).toHaveAttribute("data-status", "connected");
  await expect
    .poll(() => people(stPanel))
    .toEqual([
      "Storyteller (storyteller)",
      "Alice (player)",
      "Eve (spectator)",
    ]);
  await expect(
    stPanel.locator('[data-test="session-info-person"]', { hasText: "Alice" }),
  ).toContainText("Seat 1");

  // copying the id
  await stPanel.locator('[data-test="session-info-copy-id"]').click();
  expect(await st.evaluate(() => navigator.clipboard.readText())).toBe(
    sessionId,
  );

  // Escape closes it, and the icon has focus again
  await st.keyboard.press("Escape");
  await expect(sessionInfo(st)).toHaveCount(0);
  await expect(sessionIndicator(st)).toBeFocused();
  await expect(sessionIndicator(st)).toHaveAttribute("aria-expanded", "false");

  // Alice (a player) never sees the spectator
  const alicePanel = await openSessionInfo(alice);
  await expect
    .poll(() => people(alicePanel))
    .toEqual(["Storyteller (storyteller)", "Alice (player)"]);
  await expect(alicePanel).not.toContainText("Eve");
  await expect(
    alicePanel.locator('[data-test="session-info-group-spectator"]'),
  ).toHaveCount(0);

  // a click elsewhere closes it; the icon toggles it
  await alice.mouse.click(10, 500);
  await expect(sessionInfo(alice)).toHaveCount(0);
  await openSessionInfo(alice);
  await sessionIndicator(alice).click();
  await expect(sessionInfo(alice)).toHaveCount(0);

  // Leave session, after the confirmation: Cancel stays, OK leaves
  await (await openSessionInfo(alice))
    .locator('[data-test="session-info-leave"]')
    .click();
  await answerDialog(alice, false);
  await expectConnected(alice, { storyteller: false });
  await (await openSessionInfo(alice))
    .locator('[data-test="session-info-leave"]')
    .click();
  await answerDialog(alice, true);
  await expect(sessionIndicator(alice)).toHaveCount(0);
});
