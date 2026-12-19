// The Banshee (#351): the storyteller chooses "Banshee killed by the Demon"
// on the Banshee's token. Everyone is told and sees it on the seat; the dead
// Banshee votes 0 | 1 | 2 from the vote panel or with [Space], and keeps
// voting on later nominations: it never spends its ghost vote.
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
  toast,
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

/** A script with the Banshee on it, uploaded as the storyteller would. */
async function loadBansheeScript(st) {
  await st.locator("#app").press("2");
  const modal = st.getByRole("dialog");
  await modal.locator('[data-test="edition-custom"]').click();
  await modal.locator('input[type="file"]').setInputFiles({
    name: "banshee.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify([
        { id: "_meta", name: "Banshee test", author: "e2e" },
        "washerwoman",
        "chef",
        "banshee",
        "butler",
        "imp",
      ]),
    ),
  });
  await expect(modal).toHaveCount(0);
}

const badge = (page, name) =>
  seat(page, name).locator('[data-test="seat-banshee"]');
const panel = (page) => page.locator('[data-test="vote"]');
const count = (page, n) => panel(page).locator(`[data-test="vote-count-${n}"]`);

/** The storyteller nominates Alice (by Cara), runs the vote and closes it. */
async function voteOnAlice(st) {
  await seatMenu(st, "Cara", "Nomination");
  await seat(st, "Alice").locator('[data-test="seat-nominate"]').click();
  await expect(panel(st)).toBeVisible();
}
async function closeVote(st) {
  await panel(st).getByText("Close", { exact: true }).click();
  await expect(panel(st)).toHaveCount(0);
}

test("the Banshee killed by the Demon: announced, votes twice, always, while dead", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob", "Cara"]);
  const alice = await joinByLink(browser, link, "Alice");
  const bob = await joinByLink(browser, link, "Bob");
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");
  const everyone = [st, alice, bob];

  // Bob is the Banshee: nobody but the storyteller can tell
  await loadBansheeScript(st);
  await tokenMenu(st, "Bob", "Change Character");
  await st.getByRole("dialog").getByLabel("Banshee").click();
  await expect(st.getByRole("dialog")).toHaveCount(0);
  for (const page of [alice, bob]) {
    await expect(badge(page, "Bob")).toHaveCount(0);
  }

  // the token menu: the action, and "Tell everyone" ticked
  await seat(st, "Bob").locator('[data-test="seat-token"]').click();
  const menu = seat(st, "Bob").locator('[data-test="token-menu"]');
  await expect(
    menu.locator('[data-test="token-menu-banshee-announce"]'),
  ).toBeChecked();
  await shot(st, "banshee-token-menu");
  await menu
    .getByRole("button", { name: "Banshee killed by the Demon" })
    .click();

  for (const page of everyone) await expect(badge(page, "Bob")).toBeVisible();
  for (const page of [alice, bob]) {
    await expect(
      toast(page, "The Banshee has been killed by the Demon"),
    ).toBeVisible();
  }
  await shot(alice, "banshee-announced-player-view");

  // dead, with two votes: 0 | 1 | 2 in the vote panel, no ghost vote warning
  await voteOnAlice(st);
  await expect(count(bob, 2)).toBeVisible();
  await expect(count(alice, 2)).toHaveCount(0);
  await expect(panel(bob).locator('[data-test="ghost-vote"]')).toHaveCount(0);
  await count(bob, 2).click();
  await expect(count(bob, 2)).toHaveAttribute("aria-checked", "true");
  await expect(panel(st)).toContainText(/2 votes\s+in favor/);
  await shot(bob, "banshee-vote-panel-two");
  // [Space] steps on: 2 goes back to 0, then 1, then 2
  await bob.locator("#app").press(" ");
  await expect(count(bob, 0)).toHaveAttribute("aria-checked", "true");
  await bob.locator("#app").press(" ");
  await expect(count(bob, 1)).toHaveAttribute("aria-checked", "true");
  await bob.locator("#app").press(" ");
  await expect(count(bob, 2)).toHaveAttribute("aria-checked", "true");
  // run to the end and recorded: the ghost vote stays
  await panel(st).getByText("Start", { exact: true }).click();
  await expect(panel(st).getByText("Restart", { exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await closeVote(st);
  await expect(
    seat(st, "Bob").locator('[data-test="seat-ghost-vote"]'),
  ).toHaveCount(1);

  // and votes again on the next nomination
  await voteOnAlice(st);
  await count(bob, 1).click();
  await expect(panel(st)).toContainText(/1 vote\s+in favor/);
  await panel(st).getByText("Start", { exact: true }).click();
  await expect(panel(st).getByText("Restart", { exact: true })).toBeVisible({
    timeout: 20_000,
  });
  await closeVote(st);
  await expect(
    seat(st, "Bob").locator('[data-test="seat-ghost-vote"]'),
  ).toHaveCount(1);
  await shot(st, "banshee-storyteller-view");

  // undone from the same menu
  await tokenMenu(st, "Bob", "Undo Banshee killed by the Demon");
  for (const page of everyone) await expect(badge(page, "Bob")).toHaveCount(0);
});
