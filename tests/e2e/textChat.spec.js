// Text chat in a live game (#112): the "Chat" tab at the right edge opens
// the panel with the threads each person may read. Players write in public
// and to their neighbours (the envelope on a neighbour's token opens the
// DM); storytellers read every thread; spectators read public but write
// only in their own room.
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
  openPerson,
  openTextChat,
  seat,
  seatMenu,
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

const threadTab = (panel, name) =>
  panel.locator('[data-test="chat-thread-tab"]', {
    has: panel.page().locator(".thread-name", { hasText: name }),
  });

const tabNames = (panel) =>
  panel.locator('[data-test="chat-thread-tab"] .thread-name');

const messageTexts = (panel) =>
  panel.locator('[data-test="chat-message"] .text');

/** Type `text` in the composer and press Enter. */
async function post(panel, text) {
  const input = panel.locator('[data-test="chat-input"]');
  await input.fill(text);
  await input.press("Enter");
  await expect(input).toHaveValue("");
}

test("players chat in public and with a neighbour; the storyteller reads the DM; a non-neighbour has none", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  // Dan's seat stays empty: Alice's neighbours are Bob and nobody, Cara's
  // Bob and nobody
  await addPlayers(st, ["Alice", "Bob", "Cara", "Dan"]);
  const alice = await joinByLink(browser, link, "Alice");
  const bob = await joinByLink(browser, link, "Bob");
  const cara = await joinByLink(browser, link, "Cara");
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");
  await claimSeat(cara, "Cara");

  // the panel is open from the start on a wide screen: Alice writes in public
  const alicePanel = alice.locator('[data-test="chat-panel"]');
  await expect(alicePanel).toBeVisible();
  await expect(tabNames(alicePanel)).toHaveText([
    "Public",
    "Storyteller",
    "Bob",
  ]);
  await post(alicePanel, "Hello town");
  await expect(messageTexts(alicePanel)).toHaveText(["Hello town"]);

  // in invite mode Bob's token has an envelope and Cara's doesn't
  await alice.locator("#app").press("Enter");
  const envelope = (name) =>
    seat(alice, name).locator('[data-test="seat-message"]');
  await expect(envelope("Bob")).toBeVisible();
  await expect(envelope("Cara")).toHaveCount(0);
  await envelope("Bob").click();
  const panel = await openTextChat(alice);
  await expect(threadTab(panel, "Bob")).toHaveAttribute("aria-pressed", "true");
  // the envelope focused the composer: typing goes straight in
  await alice.keyboard.type("Psst, Bob");
  await alice.keyboard.press("Enter");
  await expect(messageTexts(panel)).toHaveText(["Psst, Bob"]);

  // Bob's panel is open on Public, so that's read; Alice's DM waits, counted
  // on its thread and on the tab
  const bobPanel = await openTextChat(bob);
  await expect(messageTexts(bobPanel)).toHaveText(["Hello town"]);
  await expect(bob.locator('[data-test="chat-badge"]')).toHaveText("1");
  await expect(
    threadTab(bobPanel, "Alice").locator('[data-test="chat-thread-unread"]'),
  ).toHaveText("1");
  await threadTab(bobPanel, "Alice").click();
  await expect(messageTexts(bobPanel)).toHaveText(["Psst, Bob"]);
  await expect(bob.locator('[data-test="chat-badge"]')).toHaveCount(0);

  // Cara sees public, but has no thread with Alice and never sees the DM
  const caraPanel = await openTextChat(cara);
  await expect(tabNames(caraPanel)).toHaveText([
    "Public",
    "Storyteller",
    "Bob",
  ]);
  await expect(messageTexts(caraPanel)).toHaveText(["Hello town"]);
  await expect(cara.locator("body")).not.toContainText("Psst, Bob");

  // the storyteller reads the DM (without writing in it) and removes the
  // public message: everyone sees a tombstone
  const stPanel = await openTextChat(st);
  await threadTab(stPanel, "Alice & Bob").click();
  await expect(messageTexts(stPanel)).toHaveText(["Psst, Bob"]);
  await expect(stPanel.locator('[data-test="chat-input"]')).toHaveCount(0);
  await threadTab(stPanel, "Public").click();
  await stPanel.locator('[data-test="chat-delete"]').click();
  await answerDialog(st, true);
  for (const p of [stPanel, caraPanel]) {
    await expect(p.locator('[data-test="chat-message-removed"]')).toHaveText(
      "Message removed by a storyteller",
    );
  }
  await expect(cara.locator("body")).not.toContainText("Hello town");
});

test("a spectator reads the public chat but can't write there; the spectator room is hidden from players", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Eve"]);
  const alice = await joinByLink(browser, link, "Alice");
  const eve = await joinByLink(browser, link, "Eve");
  await claimSeat(alice, "Alice");
  await claimSeat(eve, "Eve");
  // Eve becomes a co-storyteller, then steps down: a spectator
  // collapse the storyteller's chat panel (open by default): with two
  // seats, Eve's seat menu would open under the demon bluffs
  await expect(st.locator('[data-test="chat-panel"]')).toBeVisible();
  await st.locator('[data-test="chat-toggle"]').click();
  await expect(st.locator('[data-test="chat-panel"]')).toHaveCount(0);
  await seatMenu(st, "Eve", "Invite as co-storyteller");
  await eve.locator('[data-test="promotion-accept"]').click();
  await expectConnected(eve, { storyteller: true });
  const menu = await openMenu(eve, "user-friends");
  await menu.locator('[data-test="step-down"]').click();
  await answerDialog(eve, true);
  await expectConnected(eve, { storyteller: false });
  await closeMenu(eve);

  const alicePanel = await openTextChat(alice);
  await post(alicePanel, "Morning all");

  const evePanel = await openTextChat(eve);
  await expect(tabNames(evePanel)).toHaveText(["Public", "Spectators"]);
  await expect(messageTexts(evePanel)).toHaveText(["Morning all"]);
  await expect(evePanel.locator('[data-test="chat-input"]')).toHaveCount(0);
  await expect(evePanel.locator('[data-test="chat-read-only"]')).toContainText(
    "not write",
  );
  await threadTab(evePanel, "Spectators").click();
  await post(evePanel, "Just watching");
  await expect(messageTexts(evePanel)).toHaveText(["Just watching"]);

  // the storyteller reads the spectator room; Alice has no such thread
  const stPanel = await openTextChat(st);
  await threadTab(stPanel, "Spectators").click();
  await expect(messageTexts(stPanel)).toHaveText(["Just watching"]);
  await expect(tabNames(alicePanel)).toHaveText(["Public", "Storyteller"]);
  await expect(alice.locator("body")).not.toContainText("Just watching");
});
