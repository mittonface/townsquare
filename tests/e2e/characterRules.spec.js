// Character rules (#349): a Matron in play ends players' private chats with
// each other, and the storyteller switches that from the Matron's token.
// No voice server needed: these are engine commands, and voice follows them.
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
  startChat,
  toast,
  tokenMenu,
  uniqueSessionId,
  closePeople,
} = require("./helpers");

const SHOTS = process.env.E2E_SCREENSHOTS;

test.afterEach(({ browser }) => closePeople(browser));

const menu = (page, name) =>
  seat(page, name).locator('[data-test="token-menu"]');
const ruleSwitch = (page, name) =>
  menu(page, name).locator('[data-test="token-menu-character-rule"]');

test("the Matron ends players' private chats, and the storyteller switches it from her token", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob", "Cara"]);
  const alice = await joinByLink(browser, link, "Alice");
  const bob = await joinByLink(browser, link, "Bob");
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");

  // Alice and Bob talk privately
  const alicePanel = await startChat(alice, ["Bob"]);
  await answerChatInvite(bob);
  await expect(chatWith(alicePanel, "Alice")).toContainText("Bob");

  // the storyteller makes Cara's seat the Matron (a Traveller)
  await tokenMenu(st, "Cara", "Change Character");
  await st.locator('[data-test="role-tab-travellers"]').click();
  await st.locator('[data-test="role-option"][aria-label="Matron"]').click();
  await expect(st.getByRole("dialog")).toHaveCount(0);

  // their chat ends, they're told, without naming her
  await expect(
    toast(alice, "Private chats between players are off"),
  ).toBeVisible();
  await expect(alicePanel.locator('[data-test="place-chat"]')).toHaveCount(0);
  const notice = alicePanel.locator('[data-test="character-rule-notice"]');
  await expect(notice).toContainText("Private chats between players are off");
  await expect(notice).not.toContainText("Matron");
  if (SHOTS) {
    await alice.screenshot({ path: `${SHOTS}/matron-349-player.png` });
  }
  // invite mode offers Bob no invite
  await alicePanel.locator('[data-test="chat-start"]').click();
  await expect(
    seat(alice, "Bob").locator('[data-test="seat-invite-voice"]'),
  ).toHaveCount(0);
  await alicePanel.locator('[data-test="chat-start"]').click();

  // the switch on the Matron's token, for the storyteller only
  await seat(st, "Cara").locator('[data-test="seat-token"]').click();
  await expect(ruleSwitch(st, "Cara")).toHaveText("Allow private chats");
  if (SHOTS) {
    await st.waitForTimeout(300); // the fold-out
    await st.screenshot({ path: `${SHOTS}/matron-349-token-menu.png` });
  }
  await ruleSwitch(st, "Cara").click();
  await expect(ruleSwitch(st, "Cara")).toHaveText("Block private chats");
  await expect(
    toast(alice, "Private chats between players are allowed again"),
  ).toBeVisible();
  await expect(notice).toHaveCount(0);
  if (SHOTS) {
    await st.screenshot({ path: `${SHOTS}/matron-349-token-menu-off.png` });
  }

  // players talk again, until the storyteller blocks it once more
  await startChat(alice, ["Bob"]);
  await answerChatInvite(bob);
  await expect(chatWith(alicePanel, "Alice")).toContainText("Bob");
  await ruleSwitch(st, "Cara").click();
  await expect(ruleSwitch(st, "Cara")).toHaveText("Allow private chats");
  await expect(alicePanel.locator('[data-test="place-chat"]')).toHaveCount(0);

  // a player's token menu on the Matron has no switch
  await seat(alice, "Cara").locator('[data-test="seat-token"]').click();
  await expect(
    alice.locator('[data-test="token-menu-character-rule"]'),
  ).toHaveCount(0);
});
