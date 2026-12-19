// The Organ Grinder (#356): in play, votes are fully secret to players by
// default (no one else's vote, no thresholds or block, no marked seat), and
// the storyteller switches it from the Organ Grinder's token. A hidden rule:
// nothing players receive names it, on or off.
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
  seatMenu,
  shortcut,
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

/** Load a custom script with the Organ Grinder (an experimental Minion). */
async function loadOrganGrinderScript(st) {
  await shortcut(st, "2");
  const modal = st.getByRole("dialog");
  await modal.locator('[data-test="edition-custom"]').click();
  await modal.locator('input[type="file"]').setInputFiles({
    name: "organgrinder.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify([
        { id: "_meta", name: "Organ test" },
        "washerwoman",
        "chef",
        "organgrinder",
        "imp",
      ]),
    ),
  });
  await expect(modal).toHaveCount(0);
}

const panel = (page) => page.locator('[data-test="vote"]');
const ruleSwitch = (page, name) =>
  seat(page, name).locator('[data-test="token-menu-character-rule"]');

test("the Organ Grinder makes votes secret to players, switched from its token", async ({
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
  await loadOrganGrinderScript(st);

  // Cara is the Organ Grinder
  await tokenMenu(st, "Cara", "Change Character");
  await st
    .getByRole("dialog")
    .locator('[data-test="role-option"][aria-label="Organ Grinder"]')
    .click();
  await expect(st.getByRole("dialog")).toHaveCount(0);

  // Alice nominates Bob; Alice votes; the storyteller marks Bob
  await seatMenu(st, "Alice", "Nomination");
  await seat(st, "Bob").locator('[data-test="seat-nominate"]').click();
  await expect(panel(bob)).toContainText(/Alice\s+nominated\s+Bob/);
  await panel(alice).getByText("Hand UP").click();
  await expect(panel(st)).toContainText(/1 vote\s+in favor/);
  await panel(st).locator('[data-test="vote-mark"]').click();
  await expect(seat(st, "Bob").locator(".player")).toHaveClass(/marked/);

  // Bob sees no thresholds, no block, no mark and not Alice's hand
  await expect(
    panel(bob).locator('[data-test="vote-block-status"]'),
  ).toHaveText("Today's votes are secret");
  await expect(
    panel(bob).locator('[data-test="vote-block-needs"]'),
  ).toHaveCount(0);
  await expect(panel(bob)).not.toContainText("majority is");
  await expect(panel(bob)).toContainText("The vote is secret");
  await expect(panel(bob)).not.toContainText("in favor");
  await expect(seat(bob, "Bob").locator(".player")).not.toHaveClass(/marked/);
  await expect(seat(bob, "Alice")).toHaveAttribute("data-hand", "down");
  await shot(bob, "organ-grinder-356-player");
  // the storyteller sees it all, and that it's secret to players
  await expect(
    panel(st).locator('[data-test="vote-secret-note"]'),
  ).toBeVisible();
  await expect(panel(st).locator('[data-test="vote-block-needs"]')).toHaveText(
    "2 votes to execute",
  );
  await shot(st, "organ-grinder-356-storyteller");

  // the switch on the Organ Grinder's token, for the storyteller only
  // by keyboard: the vote panel in the middle covers part of the circle
  await seat(st, "Cara").locator('[data-test="seat-token"]').press("Enter");
  await expect(ruleSwitch(st, "Cara")).toHaveText("Stop secret votes");
  if (SHOTS) {
    await st.waitForTimeout(300); // the fold-out
    await st.screenshot({ path: `${SHOTS}/organ-grinder-356-token-menu.png` });
  }
  await ruleSwitch(st, "Cara").press("Enter");
  await expect(ruleSwitch(st, "Cara")).toHaveText("Make votes secret");
  await st.keyboard.press("Escape");

  // off: Bob sees the vote again, and the mark
  await expect(panel(bob).locator('[data-test="vote-block-needs"]')).toHaveText(
    "2 votes to execute",
  );
  await expect(panel(bob)).toContainText(/1 vote\s+in favor/);
  await expect(seat(bob, "Bob").locator(".player")).toHaveClass(/marked/);
  await expect(seat(bob, "Alice")).toHaveAttribute("data-hand", "up");

  // nothing Bob received named the rule; while it was on, no ballot but his
  // own (none) and no mark
  const views = receivedViews(bob);
  expect(views.length).toBeGreaterThan(0);
  for (const view of views) {
    expect(JSON.stringify(view)).not.toContain("organGrinder");
    expect(view.grimoire).toBeNull();
    if (view.public.settings.secretVote) {
      expect(view.ballots.votes).toEqual({});
      expect(view.public.markedSeat).toBeNull();
      expect(view.block).toBeNull();
    }
  }
  // a player's token menu on the Organ Grinder has no switch
  await panel(st).getByText("Close", { exact: true }).click();
  await expect(panel(alice)).toHaveCount(0);
  await seat(alice, "Cara").locator('[data-test="seat-token"]').click();
  await expect(
    alice.locator('[data-test="token-menu-character-rule"]'),
  ).toHaveCount(0);
});
