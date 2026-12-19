// The Voudon in play (#350): only the Voudon and the dead vote, without
// spending ghost votes, and no majority is needed; the storyteller switches
// the rules from the Voudon's token, and they switch off when it dies.
const { test, expect } = require("@playwright/test");
const {
  addPlayers,
  claimSeat,
  hostSession,
  joinByLink,
  openPerson,
  seat,
  seatMenu,
  toast,
  tokenMenu,
  uniqueSessionId,
  closePeople,
} = require("./helpers");

const SHOTS = process.env.E2E_SCREENSHOTS;

test.afterEach(({ browser }) => closePeople(browser));

const panel = (page) => page.locator('[data-test="vote"]');
const ruleSwitch = (page, name) =>
  seat(page, name).locator('[data-test="token-menu-character-rule"]');

/** The storyteller marks `name` dead with Space on the shroud. */
async function kill(st, name) {
  const shroud = seat(st, name).locator('[data-test="seat-shroud"]');
  await shroud.focus();
  await st.keyboard.press(" ");
  await expect(shroud).toHaveAccessibleName(new RegExp(`${name} is dead`));
}

test("under the Voudon only the dead and the Voudon vote, with no majority", async ({
  browser,
}) => {
  test.setTimeout(120 * 1000);
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob", "Cara", "Dan"]);
  const alice = await joinByLink(browser, link, "Alice");
  const bob = await joinByLink(browser, link, "Bob");
  const cara = await joinByLink(browser, link, "Cara");
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");
  await claimSeat(cara, "Cara");

  // Cara is the Voudon (a Traveller); Bob is dead
  await tokenMenu(st, "Cara", "Change Character");
  await st.locator('[data-test="role-tab-travellers"]').click();
  await st.locator('[data-test="role-option"][aria-label="Voudon"]').click();
  await expect(st.getByRole("dialog")).toHaveCount(0);
  await expect(
    toast(alice, "Voudon voting: only the dead and the Voudon vote"),
  ).toBeVisible();
  await kill(st, "Bob");

  // Alice nominates Dan: Alice can't vote, Bob and Cara can
  await seatMenu(st, "Alice", "Nomination");
  await seat(st, "Dan").locator('[data-test="seat-nominate"]').click();
  for (const page of [st, alice, bob, cara]) {
    await expect(panel(page)).toContainText(
      "Voudon: only the dead and the Voudon vote; no majority needed",
    );
    await expect(panel(page)).toContainText("(no majority needed)");
  }
  await expect(panel(alice)).toContainText(
    "Only the dead and the Voudon vote.",
  );
  await expect(panel(alice).getByText("Hand UP")).toHaveCount(0);
  await expect(panel(bob)).not.toContainText("This uses your ghost vote");
  await panel(bob).getByText("Hand UP").click();
  await expect(panel(st)).toContainText(/1 vote\s+in favor/);
  if (SHOTS) {
    await alice.screenshot({ path: `${SHOTS}/voudon-350-barred-player.png` });
    await st.screenshot({ path: `${SHOTS}/voudon-350-storyteller.png` });
  }
  await panel(st).getByText("Start", { exact: true }).click();
  await expect(panel(st).getByText("Restart", { exact: true })).toBeVisible({
    timeout: 30 * 1000,
  });
  if (SHOTS) {
    await st.screenshot({ path: `${SHOTS}/voudon-350-result.png` });
  }
  await panel(st).getByText("Close", { exact: true }).click();
  await expect(panel(st)).toHaveCount(0);
  // one vote put Dan on the block, and Bob kept his ghost vote
  await expect(
    seat(st, "Bob").locator('[data-test="seat-ghost-vote"]'),
  ).toBeVisible();

  // the switch on the Voudon's token
  await seat(st, "Cara").locator('[data-test="seat-token"]').click();
  await expect(ruleSwitch(st, "Cara")).toHaveText("Turn off Voudon voting");
  if (SHOTS) {
    await st.waitForTimeout(300); // the fold-out
    await st.screenshot({ path: `${SHOTS}/voudon-350-token-menu.png` });
  }
  await ruleSwitch(st, "Cara").click();
  await expect(ruleSwitch(st, "Cara")).toHaveText("Turn on Voudon voting");
  await expect(toast(alice, "Voudon voting is off")).toBeVisible();
  await ruleSwitch(st, "Cara").click();
  await expect(ruleSwitch(st, "Cara")).toHaveText("Turn off Voudon voting");

  // the Voudon dies: the rules switch off, Alice votes again
  await st.keyboard.press("Escape");
  await kill(st, "Cara");
  await seatMenu(st, "Alice", "Nomination");
  await seat(st, "Bob").locator('[data-test="seat-nominate"]').click();
  await expect(panel(alice).getByText("Hand UP")).toBeVisible();
  await expect(panel(alice)).not.toContainText("no majority needed");
});
