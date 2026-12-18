// Who's on the block (#297): in a sandbox game of 8 bots, the vote panel
// shows who is on the block and what each nominee needs, to the storyteller
// and (viewing as a bot) to a player. Bot 2 goes on the block with 4, Bot 3
// ties him (nobody on the block), and Bot 4 beats them both; the vote
// history marks Bot 4.
const path = require("path");
const { test, expect } = require("@playwright/test");
const {
  answerDialog,
  expectConnected,
  openPerson,
  seats,
  shortcut,
  uniqueSessionId,
} = require("./helpers");

// BLOCK_SHOTS=<dir>: also save a screenshot of the vote panel
const SHOTS = process.env.BLOCK_SHOTS;

test.afterEach(async ({ browser }) => {
  const pages = browser.contexts().flatMap((context) => context.pages());
  const nativeDialogs = pages.flatMap((page) => page.nativeDialogs || []);
  const pageErrors = pages.flatMap((page) => page.pageErrors || []);
  for (const context of browser.contexts()) await context.close();
  expect(nativeDialogs, "the app must not use native dialogs").toEqual([]);
  expect(pageErrors, "no uncaught errors").toEqual([]);
});

test("the vote panel tracks the block through a tie and a higher vote", async ({
  browser,
}) => {
  test.setTimeout(150 * 1000);
  const st = await openPerson(browser);
  await st.locator('[data-test="host-sandbox-button"]').click();
  await answerDialog(st, uniqueSessionId());
  await expectConnected(st, { storyteller: true });

  // 8 bots, all alive: 4 to go on the block
  await st.locator('[data-test="bots-toggle"]').click();
  const panel = st.locator('[data-test="bots-panel"]');
  await panel.locator('[data-test="bots-count"]').fill("8");
  await panel.locator('[data-test="bots-add"]').click();
  await expect(seats(st)).toHaveCount(8);
  const bot1 = panel.locator('[data-test="bot"][data-name="Bot 1"]');
  await bot1.locator('[data-test="bot-more"]').click();

  const vote = st.locator('[data-test="vote"]');
  const status = vote.locator('[data-test="vote-block-status"]');
  const needs = vote.locator('[data-test="vote-block-needs"]');
  const outcome = vote.locator('[data-test="vote-block-outcome"]');

  /** Bot 1 nominates `nominee`; the bots vote `how` ("half" or "all-yes"). */
  async function nominate(nominee, how) {
    await bot1
      .locator('[data-test="bot-nominee"]')
      .selectOption({ label: nominee });
    await bot1.locator('[data-test="bot-nominate"]').click();
    await expect(vote).toBeVisible();
    await panel.locator(`[data-test="bots-vote-${how}"]`).click();
  }

  /** Runs the vote clock to the end, quickly. */
  async function runVote() {
    for (let i = 0; i < 5; i++) {
      await vote.locator('[data-test="vote-slower"]').click();
    }
    await vote.locator('[data-test="vote-start"]').click();
    await expect(vote.locator('[data-test="vote-start"]')).toContainText(
      "Restart",
      { timeout: 30_000 },
    );
  }

  /** With BLOCK_SHOTS: the vote panel, and the whole town square. */
  async function shot(name) {
    if (!SHOTS) return;
    const box = await vote.locator(".overlay").boundingBox();
    await st.screenshot({
      path: path.join(SHOTS, `vote-panel-${name}.png`),
      clip: {
        x: box.x - 20,
        y: box.y - 20,
        width: box.width + 40,
        height: box.height + 40,
      },
    });
    await st.screenshot({ path: path.join(SHOTS, `town-square-${name}.png`) });
  }

  async function close() {
    await vote.locator('[data-test="vote-close"]').click();
    await expect(vote).toHaveCount(0);
  }

  // Bot 2: nobody on the block yet; 4 of 8 puts him there
  await nominate("2. Bot 2", "half");
  await expect(status).toHaveText("Nobody on the block");
  await expect(needs).toHaveText("4 votes to execute");
  await expect(outcome).toHaveCount(0);
  await runVote();
  await expect(outcome).toHaveText("Result: Bot 2 goes on the block (4)");
  await close();

  // Bot 3 ties him with 4: nobody on the block
  await nominate("3. Bot 3", "half");
  await expect(status).toHaveText("On the block: Bot 2 (4)");
  await expect(needs).toHaveText("4 votes to tie, 5 to execute");
  await runVote();
  await expect(outcome).toHaveText("Result: Tied at 4: nobody on the block");
  await close();

  // Bot 4 beats the tie with 8
  await nominate("4. Bot 4", "all-yes");
  await expect(status).toHaveText("Tied at 4: nobody on the block");
  await expect(needs).toHaveText("4 votes to tie, 5 to execute");
  await runVote();
  await expect(outcome).toHaveText("Result: Bot 4 goes on the block (8)");
  await shot("storyteller");

  // a player (seen as Bot 5) sees the same lines, from their own view
  const banner = st.locator('[data-test="view-as-banner"]');
  await panel
    .locator('[data-test="bot"][data-name="Bot 5"]')
    .locator('[data-test="bot-view-as"]')
    .click();
  await expect(banner).toBeVisible();
  await expect(needs).toHaveText("4 votes to tie, 5 to execute");
  await expect(status).toHaveText("Tied at 4: nobody on the block");
  await expect(outcome).toHaveText("Result: Bot 4 goes on the block (8)");
  // the player has no vote controls
  await expect(vote.locator('[data-test="vote-close"]')).toHaveCount(0);
  await shot("player");
  await banner.locator('[data-test="view-as-back"]').click();
  await expect(banner).toHaveCount(0);
  await close();

  // the vote history marks Bot 4, on the block at the end of the day
  await shortcut(st, "v");
  const rows = st.getByRole("dialog").locator('[data-test="vote-record"]');
  await expect(rows).toHaveCount(3);
  await expect(
    st.getByRole("dialog").locator('[data-test="vote-record-block"]'),
  ).toHaveCount(1);
  await expect(rows.nth(2)).toContainText("Bot 4");
  await expect(rows.nth(2)).toContainText("on the block");
});
