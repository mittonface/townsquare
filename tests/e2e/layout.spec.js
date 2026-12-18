// The grimoire layout (#148): edge tabs, docked panels, floating windows
// and the right-hand script panels, and that this browser remembers them.
const { test, expect } = require("@playwright/test");
const {
  addPlayers,
  claimSeat,
  closeMenu,
  openMenu,
  hostSession,
  joinByLink,
  openSettings,
  closeSettings,
  openPerson,
  reload,
  uniqueSessionId,
} = require("./helpers");

test.afterEach(async ({ browser }) => {
  const pages = browser.contexts().flatMap((context) => context.pages());
  const nativeDialogs = pages.flatMap((page) => page.nativeDialogs || []);
  const pageErrors = pages.flatMap((page) => page.pageErrors || []);
  for (const context of browser.contexts()) await context.close();
  expect(nativeDialogs, "the app must not use native dialogs").toEqual([]);
  expect(pageErrors, "no uncaught errors").toEqual([]);
});

async function game(browser) {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob"]);
  const alice = await joinByLink(browser, link, "Alice");
  await claimSeat(alice, "Alice");
  return { st, alice, link };
}

const leftPanel = (page, panel) =>
  page.locator(`[data-test="left-panel"][data-panel="${panel}"]`);
const floating = (page, panel) =>
  page.locator(`[data-test="floating-window"][data-panel="${panel}"]`);
const rightTab = (page, panel) =>
  page.locator(`[data-test="right-tab"][data-panel="${panel}"]`);

test("left tabs open one docked panel at a time and close it again", async ({
  browser,
}) => {
  const { st } = await game(browser);
  const text = st.locator('[data-test="chat-toggle"]');
  const voice = st.locator('[data-test="panel-toggle"]');
  const bluffs = st.locator('[data-test="bluffs-toggle"]');
  // the text chat is docked by default
  await expect(leftPanel(st, "text")).toBeVisible();
  await expect(text).toHaveAttribute("aria-expanded", "true");
  await voice.click();
  await expect(leftPanel(st, "voice")).toBeVisible();
  await expect(leftPanel(st, "text")).toHaveCount(0);
  await expect(text).toHaveAttribute("aria-expanded", "false");
  await expect(voice).toHaveAttribute("aria-expanded", "true");
  await bluffs.click();
  await expect(leftPanel(st, "bluffs")).toContainText("Demon may bluff");
  // the same tab closes it
  await bluffs.click();
  await expect(st.locator('[data-test="left-panel"]')).toHaveCount(0);
  await expect(bluffs).toHaveAttribute("aria-expanded", "false");
  // the storyteller's camera tile sits in the top-left corner
  const tile = await st.locator('[data-test="storyteller-tile"]').boundingBox();
  expect(tile.x).toBeLessThan(80);
  expect(tile.y).toBeLessThan(40);
});

test("a panel pops out, is dragged, and is still there after a reload", async ({
  browser,
}) => {
  const { st } = await game(browser);
  await st.locator('[data-test="panel-popout"]').click();
  const win = floating(st, "text");
  await expect(win).toBeVisible();
  await expect(leftPanel(st, "text")).toHaveCount(0);
  const bar = win.locator('[data-test="floating-titlebar"]');
  const start = await bar.boundingBox();
  await st.mouse.move(start.x + 40, start.y + 10);
  await st.mouse.down();
  await st.mouse.move(start.x + 340, start.y + 210, { steps: 6 });
  await st.mouse.up();
  const moved = await win.boundingBox();
  expect(Math.round(moved.x - start.x)).toBeGreaterThan(280);
  // resize from the corner grip
  const grip = await win.locator('[data-test="floating-resize"]').boundingBox();
  await st.mouse.move(grip.x + 8, grip.y + 8);
  await st.mouse.down();
  await st.mouse.move(grip.x + 108, grip.y + 58, { steps: 4 });
  await st.mouse.up();
  const resized = await win.boundingBox();
  expect(resized.width - moved.width).toBeGreaterThan(90);

  // a second window floats too; clicking the first brings it forward
  await st.locator('[data-test="panel-toggle"]').click();
  await st.locator('[data-test="panel-popout"]').click();
  await expect(floating(st, "voice")).toBeVisible();
  const z = (panel) =>
    floating(st, panel).evaluate((el) => Number(getComputedStyle(el).zIndex));
  expect(await z("voice")).toBeGreaterThan(await z("text"));
  await win.locator('[data-test="floating-titlebar"]').click();
  expect(await z("text")).toBeGreaterThan(await z("voice"));

  // typing in the floating chat doesn't trigger shortcuts ([N] turns night,
  // [Q] opens Settings)
  const input = win.locator('[data-test="chat-input"]');
  await input.fill("nnn qqq");
  await expect(input).toHaveValue("nnn qqq");
  await expect(st.locator("#app")).not.toHaveClass(/night/);
  await expect(st.locator('[data-test="settings"]')).toHaveCount(0);

  await reload(st, { storyteller: true });
  await expect(floating(st, "text")).toBeVisible();
  await expect(floating(st, "voice")).toBeVisible();
  const after = await floating(st, "text").boundingBox();
  expect(Math.abs(after.x - resized.x)).toBeLessThan(2);
  expect(Math.abs(after.y - resized.y)).toBeLessThan(2);
  expect(Math.abs(after.width - resized.width)).toBeLessThan(2);

  // a smaller window keeps it on screen
  await st.setViewportSize({ width: 700, height: 500 });
  await st.setViewportSize({ width: 900, height: 600 });
  const clamped = await floating(st, "text").boundingBox();
  expect(clamped.x + clamped.width).toBeLessThanOrEqual(900);
  expect(clamped.y + clamped.height).toBeLessThanOrEqual(600);

  // docking it back
  await floating(st, "text").locator('[data-test="floating-dock"]').click();
  await expect(floating(st, "text")).toHaveCount(0);
  await expect(leftPanel(st, "text")).toBeVisible();
});

test("players see the night order tabs only with the setting; storytellers always", async ({
  browser,
}) => {
  const { st, alice } = await game(browser);
  for (const panel of ["characters", "firstNight", "otherNights"]) {
    await expect(rightTab(st, panel)).toBeVisible();
  }
  await expect(rightTab(alice, "characters")).toBeVisible();
  await expect(rightTab(alice, "firstNight")).toHaveCount(0);
  await expect(rightTab(alice, "otherNights")).toHaveCount(0);

  // the characters, compact then expanded, and remembered
  await rightTab(alice, "characters").click();
  const panel = alice.locator('[data-test="right-panel"]');
  await expect(
    panel.locator('[data-test="character-row"]').first(),
  ).toBeVisible();
  await expect(panel.locator('[data-test="character-ability"]')).toHaveCount(0);
  await panel.locator('[data-test="panel-mode"]').click();
  await expect(
    panel.locator('[data-test="character-ability"]').first(),
  ).toBeVisible();

  const settings = await openSettings(alice, "game");
  await settings.locator('[data-test="show-night-orders"]').click();
  await expect(rightTab(alice, "firstNight")).toBeVisible();
  await expect(rightTab(alice, "otherNights")).toBeVisible();
  await closeSettings(alice);
  await rightTab(alice, "firstNight").click();
  await expect(panel.locator('[data-test="night-row"]').first()).toBeVisible();

  await reload(alice, { storyteller: false });
  await expect(rightTab(alice, "otherNights")).toBeVisible();
  await expect(panel).toHaveAttribute("data-panel", "firstNight");
});

test("a right tab cycles closed, compact, detailed, closed, like its key (#280)", async ({
  browser,
}) => {
  const { st } = await game(browser);
  const panel = st.locator('[data-test="right-panel"]');
  const abilities = panel.locator('[data-test="character-ability"]');
  const tab = rightTab(st, "characters");

  await tab.click();
  await expect(panel).toBeVisible();
  await expect(abilities).toHaveCount(0);
  await expect(tab).toHaveAttribute("aria-label", /Show the full text/);
  await tab.click();
  await expect(abilities.first()).toBeVisible();
  await expect(tab).toHaveAttribute("aria-label", "Hide Characters");
  await tab.click();
  await expect(panel).toHaveCount(0);
  // the detailed view isn't remembered by the tab: it opens compact again
  await tab.click();
  await expect(panel).toBeVisible();
  await expect(abilities).toHaveCount(0);

  // another tab opens compact
  await tab.click();
  await rightTab(st, "firstNight").click();
  await expect(panel).toHaveAttribute("data-panel", "firstNight");
  await expect(panel.locator('[data-test="night-reminder"]')).toHaveCount(0);
  await rightTab(st, "firstNight").click();
  await expect(
    panel.locator('[data-test="night-reminder"]').first(),
  ).toBeVisible();
  await rightTab(st, "firstNight").click();
  await expect(panel).toHaveCount(0);

  // the C key follows the same cycle
  await st.keyboard.press("c");
  await expect(panel).toHaveAttribute("data-panel", "characters");
  await expect(abilities).toHaveCount(0);
  await st.keyboard.press("c");
  await expect(abilities.first()).toBeVisible();
  await st.keyboard.press("c");
  await expect(panel).toHaveCount(0);

  // and so does O (the first night's order before the game starts)
  await st.keyboard.press("o");
  await expect(panel).toHaveAttribute("data-panel", "firstNight");
  await expect(panel.locator('[data-test="night-reminder"]')).toHaveCount(0);
  await st.keyboard.press("o");
  await expect(
    panel.locator('[data-test="night-reminder"]').first(),
  ).toBeVisible();
  await st.keyboard.press("o");
  await expect(panel).toHaveCount(0);
});

test("the status block shows the phase, who is alive and the connection", async ({
  browser,
}) => {
  const { st } = await game(browser);
  const status = st.locator('[data-test="status-block"]');
  await expect(status.locator('[data-test="status-phase"]')).toHaveText(
    "In between games",
  );
  await expect(status.locator('[data-test="status-alive"]')).toHaveText(
    "2 / 2 players alive",
  );
  await expect(
    status.locator('[data-test="status-connection"]'),
  ).toHaveAttribute("data-status", "connected");
  await st.locator("#app").press("n");
  await expect(status.locator('[data-test="status-phase"]')).toHaveText(
    "Night 1",
  );
});

test("on a phone the tabs open bottom sheets, one at a time, and nothing floats", async ({
  browser,
}) => {
  const { link } = await game(browser);
  const bob = await joinByLink(browser, link, "Bob", {
    viewport: { width: 390, height: 844 },
  });
  await claimSeat(bob, "Bob");
  await bob.locator('[data-test="chat-toggle"]').click();
  const sheet = leftPanel(bob, "text");
  if (!(await sheet.isVisible())) {
    await bob.locator('[data-test="chat-toggle"]').click();
  }
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('[data-test="panel-popout"]')).toHaveCount(0);
  const box = await sheet.boundingBox();
  expect(box.y + box.height).toBeGreaterThan(780);
  await rightTab(bob, "characters").click();
  await expect(bob.locator('[data-test="right-panel"]')).toBeVisible();
  await expect(sheet).toHaveCount(0);
});

// #273: once the menu is closed its panel is not drawn, and the page has not
// been scrolled sideways by the turned-away panel's box off the right edge.
test("the closed cog menu leaves nothing drawn at the right edge", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob"]);
  await st.setViewportSize({ width: 1280, height: 720 });
  const panel = st.locator("#menu-items");
  const expectClosed = async () => {
    await expect(panel).toBeHidden();
    const scrolled = await st.evaluate(() =>
      [document.scrollingElement, document.body, document.getElementById("app")]
        .map((el) => (el ? el.scrollLeft : 0))
        .some((x) => x !== 0),
    );
    expect(scrolled, "the page is not scrolled sideways").toBe(false);
    await expect(st.locator('[data-test="menu-toggle"]')).toBeVisible();
  };
  await expectClosed();

  // closed with the cog, on each tab
  for (const tab of ["new-game", "during-game", "app"]) {
    await openMenu(st, tab);
    await expect(panel).toBeVisible();
    await closeMenu(st);
    await expectClosed();
  }

  // closed after a row opened another window (Town Square, Settings)
  await openMenu(st, "during-game");
  await st.locator('[data-test="menu-item-town-square"]').click();
  await expect(st.locator('[data-test="town-square-card"]')).toBeVisible();
  await closeMenu(st);
  await expectClosed();
  await openMenu(st, "app");
  await st.locator('[data-test="menu-item-settings"]').click();
  await expect(st.locator('[data-test="settings"]')).toBeVisible();
  await closeSettings(st);
  await closeMenu(st);
  await expectClosed();

  // Escape and a click elsewhere leave it closed
  await st.keyboard.press("Escape");
  await st.mouse.click(300, 600);
  await expectClosed();
});
