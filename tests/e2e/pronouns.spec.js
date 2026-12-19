// Pronouns (#307): set in the account (from your own seat's menu or the
// User settings tab), shown under your name on your seat, after it in chat,
// updated live; the storyteller notes an empty seat's; a spectator's never
// reach players.
const { test, expect } = require("@playwright/test");
const {
  accountForm,
  addSeat,
  addPlayers,
  answerDialog,
  claimSeat,
  closeMenu,
  expectConnected,
  hostSession,
  joinByLink,
  openMenu,
  openPerson,
  openSettings,
  openTextChat,
  receivedViews,
  seat,
  seatMenu,
  seats,
  toast,
  uniqueSessionId,
  closePeople,
} = require("./helpers");

test.afterEach(({ browser }) => closePeople(browser));

/** Where screenshots go when E2E_SCREENSHOTS names a directory. */
const SHOTS = process.env.E2E_SCREENSHOTS;
async function shot(page, name) {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

const seatPronouns = (page, name) =>
  seat(page, name).locator('[data-test="seat-pronouns"]');

/** Save `pronouns` in the account window, which must be open. */
async function savePronouns(page, pronouns) {
  const form = accountForm(page);
  const saved = toast(page, pronouns ? "Pronouns saved" : "Pronouns removed");
  // an earlier save's toast may still be up (TOAST_DURATION): wait it out, so
  // the toast checked below is this save's own
  await expect(saved).toHaveCount(0);
  await form.locator('[data-test="pronouns"]').fill(pronouns);
  await form.locator('[data-test="save-pronouns"]').click();
  await expect(saved).toBeVisible();
}

async function closeAccount(page) {
  await page
    .locator(".modal", { has: accountForm(page) })
    .getByRole("button", { name: "Close" })
    .click();
  await expect(accountForm(page)).toBeHidden();
}

test("a player's account pronouns show under their name and in chat, and change live", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob"]);
  const alice = await joinByLink(browser, link, "Alice");
  const bob = await joinByLink(browser, link, "Bob");
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");
  await expect(seatPronouns(bob, "Alice")).toHaveCount(0);

  // Change Pronouns on her own seat opens her account, on the pronouns
  await seatMenu(alice, "Alice", "Change Pronouns");
  const field = accountForm(alice).locator('[data-test="pronouns"]');
  await expect(field).toBeFocused();
  await savePronouns(alice, "she/her");
  await shot(alice, "account-pronouns");
  await closeAccount(alice);
  // the seat menu closed when the account window opened
  await expect(
    seat(alice, "Alice").locator('[data-test="seat-menu"]'),
  ).toBeHidden();
  await shot(alice, "after-account");

  // everyone sees them under her name
  for (const page of [st, bob, alice]) {
    await expect(seatPronouns(page, "Alice")).toHaveText("she/her");
  }
  await shot(bob, "seat-pronouns");

  // and after her name in chat
  const panel = await openTextChat(alice);
  const input = panel.locator('[data-test="chat-input"]');
  await input.fill("Morning all");
  await input.press("Enter");
  const bobChat = await openTextChat(bob);
  const message = bobChat.locator('[data-test="chat-message"]', {
    hasText: "Morning all",
  });
  await expect(
    message.locator('[data-test="chat-message-pronouns"]'),
  ).toHaveText("she/her");
  await shot(bob, "chat-pronouns");

  // a change from the User settings tab reaches everyone at once
  const settings = await openSettings(alice, "user");
  await settings.locator('[data-test="change-pronouns"]').click();
  await savePronouns(alice, "they/them");
  await expect(seatPronouns(bob, "Alice")).toHaveText("they/them");
  await expect(
    message.locator('[data-test="chat-message-pronouns"]'),
  ).toHaveText("they/them");
  // cleared: nothing under her name
  await savePronouns(alice, "");
  await expect(seatPronouns(bob, "Alice")).toHaveCount(0);

  // the storyteller can't set an occupied seat's pronouns
  await seat(st, "Bob").locator('[data-test="seat-name"]').click();
  await expect(
    seat(st, "Bob")
      .locator('[data-test="seat-menu"]')
      .getByRole("button", { name: "Change Pronouns" }),
  ).toHaveCount(0);
});

test("the storyteller notes an empty seat's pronouns; a player who sits there shows their own", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Cara"]);
  await seatMenu(st, "Cara", "Change Pronouns");
  await answerDialog(st, "xe/xem");
  await expect(seatPronouns(st, "Cara")).toHaveText("xe/xem");

  const cara = await joinByLink(browser, link, "Cara");
  await expect(seatPronouns(cara, "Cara")).toHaveText("xe/xem");
  await shot(st, "empty-seat-pronouns");
  // claimed: Cara has none, and the note is gone
  await claimSeat(cara, "Cara");
  await expect(seatPronouns(st, "Cara")).toHaveCount(0);
});

test("a spectator's pronouns reach storytellers, never players", async ({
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
  await seatMenu(st, "Eve", "Invite as co-storyteller");
  await eve.locator('[data-test="promotion-accept"]').click();
  await expectConnected(eve, { storyteller: true });
  const menu = await openMenu(eve, "new-game");
  await menu.locator('[data-test="menu-item-step-down"]').click();
  await answerDialog(eve, true);
  await expectConnected(eve, { storyteller: false });
  await closeMenu(eve);

  const settings = await openSettings(eve, "user");
  await settings.locator('[data-test="change-pronouns"]').click();
  await savePronouns(eve, "SPECTATOR-PRONOUNS");

  // the storyteller's views carry them
  await expect
    .poll(() =>
      receivedViews(st)
        .at(-1)
        ?.members.some((m) => m.pronouns === "SPECTATOR-PRONOUNS"),
    )
    .toBe(true);
  // a later change, so Alice has had every broadcast since
  await addSeat(st);
  await expect(seats(alice)).toHaveCount(3);
  expect(alice.wsFrames.join("\n")).not.toContain("SPECTATOR-PRONOUNS");
  await expect(alice.locator("body")).not.toContainText("SPECTATOR-PRONOUNS");
});
