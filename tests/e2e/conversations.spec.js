// Private chats (ADR 0001 section 7) from the side panel's "Voice & places"
// tab: a player starts a chat by clicking a seat and the other accepts, a
// third asks to join and is let in, the storyteller enters, and nightfall
// ends the chat once it's players only. No voice server needed: these are
// engine commands, and voice follows them (voice.spec.js).
const { test, expect } = require("@playwright/test");
const {
  addPlayers,
  answerChatInvite,
  chatWith,
  claimSeat,
  hostSession,
  joinByLink,
  openPerson,
  openPlaces,
  seat,
  shortcut,
  startChat,
  toast,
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

/** The names listed in a place, in order. */
const members = (place) =>
  place
    .locator(".members li:not(.invited):not(.empty)")
    .evaluateAll((items) =>
      items.map((li) => li.firstChild.textContent.trim()),
    );

test("start a chat, accept, ask to join, the storyteller enters, nightfall ends it", async ({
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

  // 1. Alice starts a chat by clicking Bob's seat; Bob is told and accepts
  const alicePanel = await startChat(alice, ["Bob"]);
  await expect(chatWith(alicePanel, "Alice")).toContainText("Bob (invited)");
  await expect(toast(bob, "Alice invites you to a private chat")).toBeVisible();
  await expect(bob.locator('[data-test="panel-badge"]')).toHaveText("1");
  const bobPanel = await answerChatInvite(bob);
  await expect(bob.locator('[data-test="panel-badge"]')).toHaveCount(0);
  const bobsChat = chatWith(bobPanel, "Bob");
  await expect(bobsChat).toHaveClass(/mine/);
  await expect.poll(() => members(bobsChat)).toEqual(["Alice", "Bob"]);

  // everyone sees who is away, on the seats and in the panel
  await expect(
    seat(st, "Alice").locator('[data-test="seat-in-chat"]'),
  ).toHaveCount(1);
  await expect(
    seat(cara, "Bob").locator('[data-test="seat-in-chat"]'),
  ).toHaveCount(1);
  await expect(
    seat(cara, "Cara").locator('[data-test="seat-in-chat"]'),
  ).toHaveCount(0);
  await expect(
    seat(alice, "Bob").locator('[data-test="seat-in-chat"]'),
  ).toHaveClass(/with-me/);

  // 2. Cara asks to join; Bob (who didn't start it) lets her in
  const caraPanel = await openPlaces(cara);
  const caraSees = chatWith(caraPanel, "Alice");
  await expect.poll(() => members(caraSees)).toEqual(["Alice", "Bob"]);
  await caraSees.locator('[data-test="chat-request"]').click();
  await expect(caraSees.locator('[data-test="chat-requested"]')).toBeVisible();
  await expect(toast(bob, "Cara asks to join your chat")).toBeVisible();
  const request = bobPanel.locator('[data-test="join-request"]');
  await expect(request).toContainText("Cara asks to join your chat");
  await request.locator('[data-test="join-request-approve"]').click();
  await expect(request).toHaveCount(0);
  await expect(caraSees).toHaveClass(/mine/);
  await expect(toast(cara, "You joined Private chat 1")).toBeVisible();
  await expect.poll(() => members(caraSees)).toEqual(["Alice", "Bob", "Cara"]);

  // 3. the storyteller enters without asking, and everyone sees them there
  const stPanel = await openPlaces(st);
  const stSees = chatWith(stPanel, "Alice");
  await expect(stSees.locator('[data-test="chat-request"]')).toHaveCount(0);
  await stSees.locator('[data-test="chat-enter"]').click();
  await expect(stSees).toHaveClass(/mine/);
  await expect
    .poll(() => members(chatWith(alicePanel, "Alice")))
    .toEqual(["Alice", "Bob", "Cara", "Storyteller"]);
  // and steps back out to the square
  await stPanel.locator('[data-test="chat-leave"]').click();
  await expect(stPanel.locator('[data-test="place-square"]')).toHaveClass(
    /mine/,
  );

  // 4. nightfall: the chat is players only, so it ends and they're told
  await shortcut(st, "s");
  for (const page of [alice, bob, cara]) {
    await expect(
      toast(page, "Night falls: your private chat ended"),
    ).toBeVisible();
    const panel = await openPlaces(page);
    await expect(panel.locator('[data-test="place-chat"]')).toHaveCount(0);
    await expect(panel.locator('[data-test="place-square"]')).toHaveClass(
      /mine/,
    );
    // at night players can't start one
    await expect(panel.locator('[data-test="chat-start"]')).toHaveCount(0);
  }
  await expect(
    seat(st, "Alice").locator('[data-test="seat-in-chat"]'),
  ).toHaveCount(0);
  // the storyteller still can
  await expect(stPanel.locator('[data-test="chat-start"]')).toBeVisible();
});

test("on a phone held upright the panel covers no seat, and Escape closes it", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob", "Cara", "Dan", "Eve", "Fay", "Gus"]);
  const alice = await joinByLink(browser, link, "Alice");
  await claimSeat(alice, "Alice");
  const bob = await joinByLink(browser, link, "Bob", {
    viewport: { width: 390, height: 844 },
  });
  await claimSeat(bob, "Bob");
  await startChat(alice, ["Bob"]);
  await answerChatInvite(bob);
  // the panel and the folded bluffs keep clear of every seat
  await expect(bob.locator("#townsquare > .bluffs")).toHaveClass(/closed/);
  await expect
    .poll(() =>
      bob.evaluate(() => {
        const box = (el) => el.getBoundingClientRect();
        const hit = (a, b) =>
          a.left < b.right &&
          b.left < a.right &&
          a.top < b.bottom &&
          b.top < a.bottom;
        const others = [
          box(document.querySelector('[data-test="side-panel"]')),
          box(document.querySelector("#townsquare > .bluffs")),
        ];
        return [
          ...document.querySelectorAll("#townsquare .circle > li .player"),
        ].filter((seat) => others.some((o) => hit(box(seat), o))).length;
      }),
    )
    .toBe(0);
  // Escape closes it, focus returns to its button, the bluffs come back
  await bob.keyboard.press("Escape");
  await expect(bob.locator('[data-test="side-panel"]')).toHaveCount(0);
  await expect(bob.locator('[data-test="panel-toggle"]')).toBeFocused();
  await expect(bob.locator("#townsquare > .bluffs")).not.toHaveClass(/closed/);
});
