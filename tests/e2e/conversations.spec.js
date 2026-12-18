// Private chats (ADR 0001 section 7) and public rooms (#125) from the Chats
// panel: a player starts a chat by clicking a seat and the other accepts, a
// third asks to join and is let in, the storyteller enters, and nightfall
// ends the chat once it's players only; players walk into public rooms,
// which close at nightfall. No voice server needed: these are engine
// commands, and voice follows them (voice.spec.js).
const { test, expect } = require("@playwright/test");
const {
  addPlayers,
  answerChatInvite,
  answerDialog,
  appDialog,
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

/** The names listed in a private chat, in order. */
const members = (place) =>
  place
    .locator('[data-test="place-member"]')
    .evaluateAll((items) => items.map((span) => span.textContent.trim()));

/** The names listed in a public room. */
const occupants = (panel, room) =>
  panel.locator(`[data-place="${room}"] [data-test="room-occupants"]`);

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
  await expect(bobsChat).toHaveAttribute("aria-current", "location");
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
  ).toHaveAttribute("data-with-me", "true");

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
  await expect(caraSees).toHaveAttribute("aria-current", "location");
  await expect(toast(cara, "You joined Private chat 1")).toBeVisible();
  await expect.poll(() => members(caraSees)).toEqual(["Alice", "Bob", "Cara"]);

  // 3. the storyteller enters without asking, and everyone sees them there
  const stPanel = await openPlaces(st);
  const stSees = chatWith(stPanel, "Alice");
  await expect(stSees.locator('[data-test="chat-request"]')).toHaveCount(0);
  await stSees.locator('[data-test="chat-enter"]').click();
  await expect(stSees).toHaveAttribute("aria-current", "location");
  await expect
    .poll(() => members(chatWith(alicePanel, "Alice")))
    .toEqual(["Alice", "Bob", "Cara", "Storyteller"]);
  // and steps back out to the square
  await stPanel.locator('[data-test="chat-leave"]').click();
  await expect(stPanel.locator('[data-test="place-here"]')).toHaveText(
    "You're in the town square",
  );

  // 4. nightfall: the chat is players only, so it ends and they're told
  await shortcut(st, "n");
  for (const page of [alice, bob, cara]) {
    await expect(
      toast(page, "Night falls: your private chat ended"),
    ).toBeVisible();
    const panel = await openPlaces(page);
    await expect(panel.locator('[data-test="place-chat"]')).toHaveCount(0);
    await expect(panel.locator('[data-test="place-here"]')).toHaveText(
      "You're in the town square",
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

test("public rooms: walk in with a click, see who is there, storytellers included; they close at nightfall", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob"]);
  const alice = await joinByLink(browser, link, "Alice");
  const bob = await joinByLink(browser, link, "Bob");
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");

  // the panel opens from the VOICE tab at the left edge
  const toggle = alice.locator('[data-test="panel-toggle"]');
  await expect(toggle).toContainText(/voice/i);
  const box = await toggle.boundingBox();
  expect(box.x).toBeLessThan(20);
  const alicePanel = await openPlaces(alice);
  await expect(
    alicePanel.locator('[data-test="place-room"] .room-name'),
  ).toHaveText(["Potion Shop", "Tower", "Cathedral", "Campfire", "Riverside"]);
  await expect(alicePanel.locator('[data-test="chat-start"]')).toHaveText(
    /Request Private Chat/,
  );

  // Alice walks into the Tower; Bob sees her there and follows
  await alicePanel
    .locator('[data-place="tower"] [data-test="room-enter"]')
    .click();
  await expect(alicePanel.locator('[data-place="tower"]')).toHaveAttribute(
    "aria-current",
    "location",
  );
  await expect(alicePanel.locator('[data-test="place-here"]')).toHaveText(
    "You're in the Tower",
  );
  const bobPanel = await openPlaces(bob);
  await expect(occupants(bobPanel, "tower")).toHaveText("Alice");
  await bobPanel
    .locator('[data-place="tower"] [data-test="room-enter"]')
    .click();
  await expect(occupants(alicePanel, "tower")).toHaveText("Alice, Bob");
  await expect(
    occupants(alicePanel, "tower").locator('[data-me="true"]'),
  ).toHaveText("Alice");

  // the storyteller walks in too, listed like anyone
  const stPanel = await openPlaces(st);
  await stPanel
    .locator('[data-place="tower"] [data-test="room-enter"]')
    .click();
  await expect(occupants(stPanel, "tower")).toHaveText(
    "Alice, Bob, Storyteller",
  );
  await expect(occupants(bobPanel, "tower")).toHaveText(
    "Alice, Bob, Storyteller",
  );

  // Bob moves on to the Campfire
  await bobPanel
    .locator('[data-place="campfire"] [data-test="room-enter"]')
    .click();
  await expect(occupants(alicePanel, "tower")).toHaveText("Alice, Storyteller");
  await expect(occupants(alicePanel, "campfire")).toHaveText("Bob");

  // nightfall closes the rooms: everyone back in the town square
  await shortcut(st, "n");
  for (const [page, panel] of [
    [alice, alicePanel],
    [bob, bobPanel],
  ]) {
    await expect(
      toast(page, "Night falls: the public rooms close"),
    ).toBeVisible();
    await expect(panel.locator('[data-test="place-here"]')).toHaveText(
      "You're in the town square",
    );
    await expect(panel).toContainText("closed at night");
    await expect(
      panel.locator('[data-place="tower"] [data-test="room-enter"]'),
    ).toBeDisabled();
  }
  await expect(occupants(stPanel, "tower")).toHaveText("empty");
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
  // the panel is a sheet below the circle, clear of every seat, and can't
  // pop out (#148)
  const sheet = bob.locator('[data-test="left-panel"][data-panel="voice"]');
  await expect(sheet).toBeVisible();
  await expect(sheet.locator('[data-test="panel-popout"]')).toHaveCount(0);
  await expect
    .poll(() =>
      bob.evaluate(() => {
        const box = (el) => el.getBoundingClientRect();
        const hit = (a, b) =>
          a.left < b.right &&
          b.left < a.right &&
          a.top < b.bottom &&
          b.top < a.bottom;
        const sheet = box(
          document.querySelector(
            '[data-test="left-panel"][data-panel="voice"]',
          ),
        );
        return [
          ...document.querySelectorAll("#townsquare .circle > li .player"),
        ].filter((seat) => hit(box(seat), sheet)).length;
      }),
    )
    .toBe(0);
  // Escape closes it, and focus returns to its tab
  await sheet.focus();
  await bob.keyboard.press("Escape");
  await expect(sheet).toHaveCount(0);
  await expect(bob.locator('[data-test="panel-toggle"]')).toBeFocused();
});

test("Recall to Town Square (#244): those away are asked back, nobody else hears of it", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob"]);
  const alice = await joinByLink(browser, link, "Alice");
  const bob = await joinByLink(browser, link, "Bob");
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");

  // night: the storyteller talks with Alice; Bob is in the town square
  await shortcut(st, "n");
  await startChat(st, ["Alice"]);
  await answerChatInvite(alice);
  const away = seat(st, "Alice").locator('[data-test="seat-in-chat"]');
  await expect(away).toHaveCount(1);

  await shortcut(st, "r");
  await expect(
    toast(st, "Everyone away from the town square was asked to come back"),
  ).toBeVisible();
  // Alice is asked, and nobody has moved her
  await expect(appDialog(alice)).toContainText(
    "The storyteller asks everyone to come back to the town square",
  );
  await expect(away).toHaveCount(1);
  // Bob hears nothing of it
  await expect(appDialog(bob)).toHaveCount(0);
  expect(bob.wsFrames.some((f) => f.includes("recall"))).toBe(false);

  // Alice goes back herself
  await answerDialog(alice, true);
  await expect(away).toHaveCount(0);
});

test("a card dims while its player is away (#246), but not at night with the storyteller", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob"]);
  const alice = await joinByLink(browser, link, "Alice");
  const bob = await joinByLink(browser, link, "Bob");
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");
  const card = (page, name) => seat(page, name).locator("[data-seat-card]");
  const picture = (page, name) =>
    card(page, name).locator(".placeholder").first();

  // by day Alice walks into the Tower: her card dims for Bob, not for herself
  await expect(card(bob, "Alice")).toHaveAttribute("data-away", "false");
  const alicePanel = await openPlaces(alice);
  await alicePanel
    .locator('[data-place="tower"] [data-test="room-enter"]')
    .click();
  await expect(card(bob, "Alice")).toHaveAttribute("data-away", "true");
  await expect(card(st, "Alice")).toHaveAttribute("data-away", "true");
  await expect(card(alice, "Alice")).toHaveAttribute("data-away", "false");
  await expect(picture(bob, "Alice")).toHaveCSS("opacity", "0.45");
  await expect(picture(bob, "Bob")).toHaveCSS("opacity", "1");
  // and comes back
  await alicePanel.locator('[data-test="chat-leave"]').click();
  await expect(card(bob, "Alice")).toHaveAttribute("data-away", "false");
  await expect(picture(bob, "Alice")).toHaveCSS("opacity", "1");

  // night: the storyteller talks with Alice; to Bob she's in the town square
  await shortcut(st, "n");
  await startChat(st, ["Alice"]);
  await answerChatInvite(alice);
  await expect(card(st, "Alice")).toHaveAttribute("data-away", "true");
  await expect(card(bob, "Alice")).toHaveAttribute("data-away", "false");
  await expect(picture(bob, "Alice")).toHaveCSS("opacity", "1");
});
