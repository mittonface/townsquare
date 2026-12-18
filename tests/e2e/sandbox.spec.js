// The bot sandbox (#248): an allow-listed storyteller (everyone, on the
// development server the tests run) hosts a sandbox game, fills it with
// bots, runs a nomination with mixed bot votes, and views the game as one
// bot, seeing exactly that bot's view.
const path = require("path");
const { test, expect } = require("@playwright/test");
const {
  answerDialog,
  expectConnected,
  openPerson,
  passOutCharacters,
  receivedViews,
  roleName,
  seat,
  seats,
  toast,
  uniqueSessionId,
} = require("./helpers");

// SANDBOX_SHOTS=<dir>: also save screenshots of the panel and the banner
const SHOTS = process.env.SANDBOX_SHOTS;
async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: path.join(SHOTS, `${name}.png`) });
}

test.afterEach(async ({ browser }) => {
  const pages = browser.contexts().flatMap((context) => context.pages());
  const nativeDialogs = pages.flatMap((page) => page.nativeDialogs || []);
  const pageErrors = pages.flatMap((page) => page.pageErrors || []);
  for (const context of browser.contexts()) await context.close();
  expect(nativeDialogs, "the app must not use native dialogs").toEqual([]);
  expect(pageErrors, "no uncaught errors").toEqual([]);
});

/** The bot row named `name` in the Bots panel. */
function botRow(panel, name) {
  return panel.locator(`[data-test="bot"][data-name="${name}"]`);
}

/** The last view frame this page received (with `viewingAs`, if any). */
function lastViewFrame(page) {
  const frames = page.wsFrames
    .map((frame) => JSON.parse(frame))
    .filter((message) => message.t === "view");
  return frames[frames.length - 1];
}

test("a normal game has no Bots tab", async ({ browser }) => {
  const st = await openPerson(browser);
  await st.locator('[data-test="host-button"]').click();
  await answerDialog(st, uniqueSessionId());
  await expectConnected(st, { storyteller: true });
  await expect(st.locator('[data-test="edge-tabs"]')).toBeVisible();
  await expect(st.locator('[data-test="bots-toggle"]')).toHaveCount(0);
  expect(receivedViews(st).at(-1).public.sandbox).toBe(false);
});

test("bots fill a sandbox game, vote, and can be seen as", async ({
  browser,
}) => {
  test.setTimeout(120 * 1000);
  const st = await openPerson(browser);

  // host a sandbox game from the landing page
  await st.locator('[data-test="host-sandbox-button"]').click();
  await answerDialog(st, uniqueSessionId());
  await expectConnected(st, { storyteller: true });
  expect(receivedViews(st).at(-1).public.sandbox).toBe(true);

  // add 8 bots, seated
  await st.locator('[data-test="bots-toggle"]').click();
  const panel = st.locator('[data-test="bots-panel"]');
  await expect(panel).toBeVisible();
  await panel.locator('[data-test="bots-count"]').fill("8");
  await panel.locator('[data-test="bots-add"]').click();
  await expect(panel.locator('[data-test="bot"]')).toHaveCount(8);
  await expect(seats(st)).toHaveCount(8);
  for (let i = 1; i <= 8; i++) {
    await expect(seat(st, `Bot ${i}`)).toHaveCount(1);
  }
  await expect(
    panel.locator('[data-test="bot-seat"]', { hasText: "No seat" }),
  ).toHaveCount(0);

  // characters for everyone (the storyteller sees them all)
  await passOutCharacters(st, 8);
  for (let i = 1; i <= 8; i++) {
    expect(await roleName(seat(st, `Bot ${i}`))).not.toBe("");
  }

  // Bot 1 nominates Bot 2; the first half votes yes, the rest no
  const bot1 = botRow(panel, "Bot 1");
  await bot1.locator('[data-test="bot-more"]').click();
  await bot1
    .locator('[data-test="bot-nominee"]')
    .selectOption({ label: "2. Bot 2" });
  await bot1.locator('[data-test="bot-nominate"]').click();
  const vote = st.locator('[data-test="vote"]');
  await expect(vote).toContainText("Bot 1 nominated Bot 2");
  await panel.locator('[data-test="bots-vote-half"]').click();
  await expect(panel.locator('[data-test="bot-vote-yes"].on')).toHaveCount(4);
  await expect(panel.locator('[data-test="bot-vote-no"].on')).toHaveCount(4);
  await shot(st, "bots-panel");

  // run the vote to the end: 4 in favour, majority 4
  for (let i = 0; i < 5; i++) {
    await vote.locator('[data-test="vote-slower"]').click();
  }
  await vote.locator('[data-test="vote-start"]').click();
  await expect(vote).toContainText("4 votes in favor", { timeout: 30_000 });
  await expect(vote).toContainText("(majority is 4)");
  await expect(vote.locator('[data-test="vote-start"]')).toContainText(
    "Restart",
    { timeout: 30_000 },
  );
  await vote.locator('[data-test="vote-close"]').click();
  await expect(vote).toHaveCount(0);
  const history = receivedViews(st).at(-1).grimoire.voteHistory;
  expect(history).toHaveLength(1);
  expect(history[0]).toMatchObject({ count: 4, majority: 4 });

  // view the game as Bot 3: exactly Bot 3's view
  const bot3Id = await botRow(panel, "Bot 3").getAttribute("data-bot");
  await botRow(panel, "Bot 3").locator('[data-test="bot-view-as"]').click();
  const banner = st.locator('[data-test="view-as-banner"]');
  await expect(banner).toBeVisible();
  await expect(banner.locator('[data-test="view-as-name"]')).toHaveText(
    "Bot 3",
  );
  await expect(seat(st, "Bot 3")).toHaveAttribute("data-mine", "true");
  const frame = lastViewFrame(st);
  expect(frame.viewingAs).toBe(bot3Id);
  expect(frame.view.me.id).toBe(bot3Id);
  expect(frame.view.grimoire).toBeNull();
  expect(Object.keys(frame.view.told)).toEqual([bot3Id]);
  // Bot 3's own character, nobody else's
  expect(await roleName(seat(st, "Bot 3"))).not.toBe("");
  for (const other of [1, 2, 4, 5, 6, 7, 8]) {
    expect(await roleName(seat(st, `Bot ${other}`))).toBe("");
  }
  await shot(st, "view-as-banner");

  // and back
  await banner.locator('[data-test="view-as-back"]').click();
  await expect(banner).toHaveCount(0);
  expect(lastViewFrame(st).viewingAs).toBeUndefined();
  for (let i = 1; i <= 8; i++) {
    expect(await roleName(seat(st, `Bot ${i}`))).not.toBe("");
  }
  await expect(toast(st, "can't")).toHaveCount(0);
});
