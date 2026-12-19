// Inviting to a private voice chat from the keyboard (#127): Enter shows a
// speech bubble above every other player's token, clicking it invites them,
// they accept from the Chat Requests at the top of the Chats panel, and
// Backspace leaves the chat. The shortcuts leave typing alone.
const { test, expect } = require("@playwright/test");
const {
  addPlayers,
  claimSeat,
  hostSession,
  joinByLink,
  openPerson,
  openPlaces,
  openTextChat,
  seat,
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

const bubble = (page, name) =>
  seat(page, name).locator('[data-test="seat-invite-voice"]');

/** A game with Alice and Bob seated and the storyteller. */
async function aliceAndBob(browser) {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob"]);
  const alice = await joinByLink(browser, link, "Alice");
  const bob = await joinByLink(browser, link, "Bob");
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");
  return { st, alice, bob };
}

const here = (panel) => panel.locator('[data-test="place-here"]');

test("Enter, a bubble, the request, accept: both are in the private chat; Backspace returns to the square", async ({
  browser,
}) => {
  const { alice, bob } = await aliceAndBob(browser);
  const bobPanel = await openPlaces(bob);
  const alicePanel = await openPlaces(alice);

  // Enter: a bubble above everyone else's token, none above your own
  await alice.locator("#app").press("Enter");
  await expect(bubble(alice, "Bob")).toBeVisible();
  await expect(bubble(alice, "Alice")).toHaveCount(0);
  // the other players see nothing of it
  await expect(bubble(bob, "Alice")).toHaveCount(0);

  // clicking the bubble invites Bob
  await bubble(alice, "Bob").click();
  const request = bobPanel.locator('[data-test="chat-request-row"]');
  await expect(request).toHaveCount(1);
  await expect(request.locator('[data-test="chat-request-from"]')).toHaveText(
    "Alice",
  );
  await expect(request.locator('[data-test="chat-request-order"]')).toHaveText(
    "1",
  );

  // Bob accepts: both are in the chat the panel shows
  await request.locator('[data-test="chat-invite-accept"]').click();
  await expect(request).toHaveCount(0);
  for (const panel of [alicePanel, bobPanel]) {
    await expect(here(panel)).toHaveText("You're in Private chat 1");
    await expect(
      panel.locator('[data-test="place-chat"].mine .names'),
    ).toHaveText("Alice, Bob");
  }

  // Backspace: Alice goes back to the town square; Bob stays, alone (#188)
  await alice.locator("#app").press("Backspace");
  await expect(here(alicePanel)).toHaveText("You're in the town square");
  await expect(here(bobPanel)).toHaveText("You're in Private chat 1");
  await bob.locator("#app").press("Backspace");
  await expect(here(bobPanel)).toHaveText("You're in the town square");
  await expect(bobPanel.locator('[data-test="place-chat"]')).toHaveCount(0);
});

test("invite mode ends on Enter, Escape and a click elsewhere, and starts from the panel button", async ({
  browser,
}) => {
  const { alice } = await aliceAndBob(browser);
  const panel = await openPlaces(alice);
  const app = alice.locator("#app");

  await app.press("Enter");
  await expect(bubble(alice, "Bob")).toBeVisible();
  await app.press("Enter");
  await expect(bubble(alice, "Bob")).toHaveCount(0);

  await app.press("Enter");
  await expect(bubble(alice, "Bob")).toBeVisible();
  await app.press("Escape");
  await expect(bubble(alice, "Bob")).toHaveCount(0);
  // the first Escape only ended invite mode; the panel stays
  await expect(panel).toBeVisible();

  await app.press("Enter");
  await expect(bubble(alice, "Bob")).toBeVisible();
  await alice
    .locator('[data-test="townsquare"]')
    .click({ position: { x: 5, y: 5 } });
  await expect(bubble(alice, "Bob")).toHaveCount(0);

  // the Request Private Chat button does the same as Enter
  await panel.locator('[data-test="chat-start"]').click();
  await expect(bubble(alice, "Bob")).toBeVisible();
  await panel.locator('[data-test="chat-start"]').click();
  await expect(bubble(alice, "Bob")).toHaveCount(0);
});

test("Chat Requests are numbered in the order received", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob", "Cara"]);
  const alice = await joinByLink(browser, link, "Alice");
  const bob = await joinByLink(browser, link, "Bob");
  const cara = await joinByLink(browser, link, "Cara");
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");
  await claimSeat(cara, "Cara");
  const caraPanel = await openPlaces(cara);

  await alice.locator("#app").press("Enter");
  await bubble(alice, "Cara").click();
  await expect(caraPanel.locator('[data-test="chat-request-row"]')).toHaveCount(
    1,
  );
  await bob.locator("#app").press("Enter");
  await bubble(bob, "Cara").click();
  const rows = caraPanel.locator('[data-test="chat-request-row"]');
  await expect(rows).toHaveCount(2);
  await expect(rows.nth(0)).toContainText("Alice");
  await expect(
    rows.nth(0).locator('[data-test="chat-request-order"]'),
  ).toHaveText("1");
  await expect(rows.nth(1)).toContainText("Bob");
  await expect(
    rows.nth(1).locator('[data-test="chat-request-order"]'),
  ).toHaveText("2");

  // rejecting the first one makes Bob's the first received of those left
  await rows.nth(0).locator('[data-test="chat-invite-decline"]').click();
  await expect(rows).toHaveCount(1);
  await expect(rows.first()).toContainText("Bob");
  await expect(
    rows.first().locator('[data-test="chat-request-order"]'),
  ).toHaveText("1");
});

test("a player accepts a chat request with its number key (#309)", async ({
  browser,
}) => {
  const { alice, bob } = await aliceAndBob(browser);
  const bobPanel = await openPlaces(bob);
  await alice.locator("#app").press("Enter");
  await bubble(alice, "Bob").click();
  const request = bobPanel.locator('[data-test="chat-request-row"]');
  await expect(request).toHaveCount(1);
  // [2]: no second request; [1]: Alice's
  await bob.locator("#app").press("2");
  await expect(request).toHaveCount(1);
  await bob.locator("#app").press("1");
  await expect(request).toHaveCount(0);
  await expect(here(bobPanel)).toHaveText("You're in Private chat 1");
});

test("Enter's overlay: the envelope opens the text chat with a neighbour", async ({
  browser,
}) => {
  const { alice } = await aliceAndBob(browser);
  await alice.locator("#app").press("Enter");
  const envelope = seat(alice, "Bob").locator('[data-test="seat-message"]');
  await expect(bubble(alice, "Bob")).toBeVisible();
  await expect(envelope).toBeVisible();
  await envelope.click();
  await expect(bubble(alice, "Bob")).toHaveCount(0);
  await expect(alice.locator('[data-test="chat-input"]')).toBeVisible();
});

test("the shortcuts are ignored while typing in a field", async ({
  browser,
}) => {
  const { alice, bob } = await aliceAndBob(browser);
  const alicePanel = await openPlaces(alice);
  const bobPanel = await openPlaces(bob);
  await alice.locator("#app").press("Enter");
  await bubble(alice, "Bob").click();
  await bobPanel.locator('[data-test="chat-invite-accept"]').click();
  await expect(here(alicePanel)).toHaveText("You're in Private chat 1");

  // invite mode stays on after an invite; leave it
  await alice.locator("#app").press("Enter");
  await expect(alicePanel.locator('[data-test="chat-start"]')).toHaveAttribute(
    "aria-pressed",
    "false",
  );

  // the text chat's composer: Backspace deletes, Enter sends
  const textChat = await openTextChat(alice);
  const input = textChat.locator('[data-test="chat-input"]');
  await input.focus();
  await input.pressSequentially("hi");
  await input.press("Backspace");
  await expect(input).toHaveValue("h");
  await input.press("Enter");
  await expect(textChat.locator('[data-test="chat-message-text"]')).toHaveText([
    "h",
  ]);
  // still in the chat, and Enter didn't start invite mode (the VOICE tab
  // again: one left panel is docked at a time, #148)
  await openPlaces(alice);
  await expect(here(alicePanel)).toHaveText("You're in Private chat 1");
  await expect(alicePanel.locator('[data-test="chat-start"]')).toHaveAttribute(
    "aria-pressed",
    "false",
  );

  // outside the field the same keys work
  await alice.locator("#app").press("Backspace");
  await expect(here(alicePanel)).toHaveText("You're in the town square");
});
