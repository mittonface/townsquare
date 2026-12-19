// Keyboard access (#169): the menu, the seats and the vote work with Tab,
// Enter, Space and Escape alone. Setting up a game uses the usual helpers;
// each flow under test then starts from one focused control (as if tabbed
// to) and goes on with key presses only, never a click.
const { test, expect } = require("@playwright/test");
const {
  answerDialog,
  appDialog,
  claimSeat,
  hostSession,
  joinByLink,
  openPerson,
  reload,
  seat,
  seats,
  uniqueSessionId,
  addPlayers,
} = require("./helpers");

test.afterEach(async ({ browser }) => {
  const pages = browser.contexts().flatMap((context) => context.pages());
  const nativeDialogs = pages.flatMap((page) => page.nativeDialogs || []);
  const pageErrors = pages.flatMap((page) => page.pageErrors || []);
  for (const context of browser.contexts()) await context.close();
  expect(nativeDialogs, "the app must not use native dialogs").toEqual([]);
  expect(pageErrors, "no uncaught errors").toEqual([]);
});

/** The element that has focus is `locator`. */
const expectFocused = (locator) => expect(locator).toBeFocused();

/**
 * Press Tab until `locator` has focus (at most `max` times), as someone
 * tabbing through the page would; fails if it never does.
 */
async function tabTo(page, locator, max = 40) {
  for (let i = 0; i < max; i++) {
    if (await locator.evaluate((el) => el === document.activeElement)) return;
    await page.keyboard.press("Tab");
  }
  await expectFocused(locator);
}

test("the menu works by keyboard: open, change tab, run a row, close", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  await hostSession(st, uniqueSessionId());
  const toggle = st.locator('[data-test="menu-toggle"]');
  const menu = st.locator('[data-test="menu"]');

  // closed, nothing in the menu is in the tab order
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await toggle.focus();
  await st.keyboard.press("Tab");
  await expect(
    menu.locator('[data-test="menu-tab-new-game"]'),
  ).not.toBeFocused();

  // Enter opens it; Tab reaches the tabs, Enter picks During Game
  await toggle.focus();
  await st.keyboard.press("Enter");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  const duringTab = menu.locator('[data-test="menu-tab-during-game"]');
  await tabTo(st, duringTab);
  await st.keyboard.press("Enter");
  await expect(duringTab).toHaveAttribute("aria-pressed", "true");
  await expect(menu.locator('[data-test="menu-title"]')).toHaveText(
    "During Game",
  );

  // a row is a button: Enter and Space each run it
  const phase = menu.locator('[data-test="menu-item-phase"]');
  await tabTo(st, phase);
  await st.keyboard.press("Enter");
  await expect(phase).toContainText("Go to Day Phase");
  await st.keyboard.press(" ");
  await expect(phase).toContainText("Go to Night Phase");
  // greyed rows are out of the tab order
  await expect(
    menu.locator('[data-test="menu-item-vote-history"]'),
  ).toBeDisabled();

  // the cog closes it again
  await toggle.focus();
  await st.keyboard.press(" ");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
});

test("the menu's keys (#240): Q opens Settings, N turns night, 2 the editions", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice"]);
  const app = st.locator("#app");
  const settings = st.locator('[data-test="settings"]');
  await app.press("q");
  await expect(settings).toBeVisible();
  await st.keyboard.press("Escape");
  await expect(settings).toBeHidden();
  await app.press("n");
  await expect(
    st.locator('[data-test="status-block"] [data-test="status-phase"]'),
  ).toHaveText("Night 1");
  await app.press("2");
  await expect(st.getByRole("dialog")).toBeVisible();
  await st.keyboard.press("Escape");
  await expect(st.getByRole("dialog")).toHaveCount(0);
  // the old keys are gone: A added a seat, G hid the grimoire
  await app.press("a");
  await app.press("g");
  await expect(seats(st)).toHaveCount(1);
  await expect(st.locator('[data-test="townsquare"]')).toHaveAttribute(
    "data-grimoire",
    "shown",
  );
});

test("App Settings (#309): Q opens it, the arrows move along its tabs, Escape closes it", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice"]);
  const settings = st.locator('[data-test="settings"]');
  await st.locator("#app").press("q");
  await expect(settings).toBeVisible();
  await expect(st.getByRole("dialog")).toHaveAccessibleName("App Settings");
  const tabs = settings.getByRole("tab");
  await expect(tabs).toHaveText([
    "General",
    "User",
    "Chat",
    "Game",
    "Shortcuts",
    "Advanced",
  ]);
  const general = settings.getByRole("tab", { name: "General" });
  await expect(general).toHaveAttribute("aria-selected", "true");
  await expect(settings.locator('[data-test="camera-size"]')).toBeVisible();

  await general.focus();
  await st.keyboard.press("ArrowRight");
  const user = settings.getByRole("tab", { name: "User" });
  await expect(user).toBeFocused();
  await expect(user).toHaveAttribute("aria-selected", "true");
  await expect(settings.locator('[data-test="account-menu"]')).toBeVisible();
  await st.keyboard.press("End");
  await expect(settings.getByRole("tab", { name: "Advanced" })).toHaveAttribute(
    "aria-selected",
    "true",
  );
  await expect(settings.getByText("Reference Sheet")).toBeVisible();
  await st.keyboard.press("ArrowLeft");
  await expect(
    settings.locator('[data-test="settings-shortcuts"]'),
  ).toContainText("Gather Your Players");

  await st.keyboard.press("Escape");
  await expect(settings).toBeHidden();
  // it opens again on the tab it showed last
  await st.locator("#app").press("q");
  await expect(
    settings.getByRole("tab", { name: "Shortcuts" }),
  ).toHaveAttribute("aria-selected", "true");
});

test("the Shortcuts tab (#309): / opens it, + rebinds a key, a clash swaps, Reset All", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice"]);
  const app = st.locator("#app");
  const settings = st.locator('[data-test="settings"]');
  const list = settings.locator('[data-test="settings-shortcuts"]');
  const row = (id) => list.locator(`[data-test="shortcut-${id}"]`);

  await app.press("/");
  await expect(
    settings.getByRole("tab", { name: "Shortcuts" }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(row("deafen")).toContainText("D");

  // Settings onto K: Escape first cancels the capture, not the modal
  await list.locator('[data-test="rebind-settings"]').click();
  await expect(row("settings")).toContainText("Press a key");
  await st.keyboard.press("Escape");
  await expect(settings).toBeVisible();
  await expect(row("settings")).toContainText("Q");
  await list.locator('[data-test="rebind-settings"]').click();
  await st.keyboard.press("k");
  await expect(row("settings")).toContainText("K");

  // Show Town Square onto N, the storyteller's night key: Swap
  await list.locator('[data-test="rebind-town-square"]').click();
  await st.keyboard.press("n");
  const clash = list.locator('[data-test="shortcut-clash"]');
  await expect(clash).toContainText("Go to Night Phase");
  await clash.getByRole("button", { name: "Swap" }).click();
  await expect(row("town-square")).toContainText("N");
  await expect(row("phase")).toContainText("T");

  await st.keyboard.press("Escape");
  await expect(settings).toBeHidden();
  await app.press("q");
  await expect(settings).toBeHidden();
  await app.press("k");
  await expect(settings).toBeVisible();
  await st.keyboard.press("Escape");
  await app.press("t");
  await expect(app).toHaveClass(/night/);
  await app.press("t");
  await expect(app).not.toHaveClass(/night/);

  // kept for this browser
  await reload(st, { storyteller: true });
  await app.press("k");
  await expect(settings).toBeVisible();
  await st.keyboard.press("Escape");
  await expect(settings).toBeHidden();
  await app.press("/");

  // Reset All Shortcuts asks first
  await list.getByRole("button", { name: "Reset All Shortcuts" }).click();
  await answerDialog(st, true);
  await expect(row("settings")).toContainText("Q");
  await expect(row("town-square")).toContainText("T");
  await st.keyboard.press("Escape");
  await expect(settings).toBeHidden();
  await app.press("q");
  await expect(settings).toBeVisible();
});

test("Space during a nomination: the storyteller marks the nominee", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob"]);
  const name = seat(st, "Alice").locator('[data-test="seat-name"]');
  await name.click();
  await seat(st, "Alice")
    .locator('[data-test="seat-menu"]')
    .getByRole("button", { name: "Nomination" })
    .click();
  await seat(st, "Bob").locator('[data-test="seat-nominate"]').click();
  const mark = st.locator('[data-test="vote-mark"]');
  await expect(mark).toHaveAttribute("aria-disabled", "false");
  await st.locator("#app").press(" ");
  await expect(mark).toHaveAttribute("aria-disabled", "true");
});

test("a seat works by keyboard: its menu, renaming, the shroud, Escape", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice"]);
  const alice = seat(st, "Alice");
  const name = alice.locator('[data-test="seat-name"]');
  const seatMenu = alice.locator('[data-test="seat-menu"]');

  // Enter on the name opens its menu; Escape closes it, focus stays on the name
  await name.focus();
  await st.keyboard.press("Enter");
  await expect(seatMenu).toBeVisible();
  await expect(name).toHaveAttribute("aria-expanded", "true");
  await st.keyboard.press("Tab");
  await expect(seatMenu.getByRole("button").first()).toBeFocused();
  await st.keyboard.press("Escape");
  await expect(seatMenu).toHaveCount(0);
  await expectFocused(name);

  // Rename, by keyboard: the prompt takes the new name and Enter
  await st.keyboard.press("Enter");
  await tabTo(st, seatMenu.getByRole("button", { name: "Rename" }));
  await st.keyboard.press("Enter");
  await expect(appDialog(st)).toBeVisible();
  await st.keyboard.press("ControlOrMeta+a");
  await st.keyboard.type("Alicia");
  await st.keyboard.press("Enter");
  await expect(appDialog(st)).toHaveCount(0);
  const alicia = seat(st, "Alicia");
  await expect(alicia).toHaveCount(1);
  // the menu closed with the entry, and focus went back to the name
  await expect(alicia.locator('[data-test="seat-menu"]')).toHaveCount(0);
  await expectFocused(alicia.locator('[data-test="seat-name"]'));

  // the shroud: Space marks the seat dead, Enter alive again
  const shroud = alicia.locator('[data-test="seat-shroud"]');
  await expect(shroud).toHaveAttribute("role", "button");
  await expect(shroud).toHaveAccessibleName(/Alicia is alive/);
  await shroud.focus();
  await st.keyboard.press(" ");
  await expect(shroud).toHaveAccessibleName(/Alicia is dead/);
  await st.keyboard.press("Enter");
  await expect(shroud).toHaveAccessibleName(/Alicia is alive/);

  // the token opens its menu (#290); Escape closes it, focus on the token
  const token = alicia.locator('[data-test="seat-token"]');
  const tokenMenu = alicia.locator('[data-test="token-menu"]');
  await token.focus();
  await st.keyboard.press("Enter");
  await expect(tokenMenu).toBeVisible();
  await expect(token).toHaveAttribute("aria-expanded", "true");
  await st.keyboard.press("Tab");
  await expect(tokenMenu.getByRole("button").first()).toBeFocused();
  await st.keyboard.press("Escape");
  await expect(tokenMenu).toHaveCount(0);
  await expectFocused(token);
  // its Change Character opens the role modal
  await st.keyboard.press("Enter");
  await tabTo(st, tokenMenu.getByRole("button", { name: "Change Character" }));
  await st.keyboard.press("Enter");
  const roleModal = st.getByRole("dialog");
  await expect(roleModal).toBeVisible();
  await expect(tokenMenu).toHaveCount(0);
  // focus is in its search field; Tab reaches its Close button
  await tabTo(st, roleModal.getByRole("button", { name: "Close" }));
  await st.keyboard.press("Enter");
  await expect(st.getByRole("dialog")).toHaveCount(0);
  // and focus is back on the token
  await expectFocused(token);
});

test("a nomination and vote work by keyboard", async ({ browser }) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob"]);
  const alice = await joinByLink(browser, link, "Alice");
  await claimSeat(alice, "Alice");

  // ST: Alice's menu, "Nomination", then Bob's nominate target
  const aliceName = seat(st, "Alice").locator('[data-test="seat-name"]');
  await aliceName.focus();
  await st.keyboard.press("Enter");
  const nominationItem = seat(st, "Alice")
    .locator('[data-test="seat-menu"]')
    .getByRole("button", { name: "Nomination" });
  await tabTo(st, nominationItem);
  await st.keyboard.press("Enter");
  // only the targets in play are in the tab order
  const target = seat(st, "Bob").locator('[data-test="seat-nominate"]');
  await expect(target).toHaveAttribute("tabindex", "0");
  await expect(
    seat(st, "Bob").locator('[data-test="seat-swap"]'),
  ).not.toHaveAttribute("tabindex");
  await tabTo(st, target);
  await st.keyboard.press("Enter");
  const vote = (page) => page.locator('[data-test="vote"]');
  await expect(vote(st)).toContainText(/Alice\s+nominated\s+Bob/);

  // Alice: Space on Hand UP votes (and doesn't also raise her hand)
  const up = vote(alice).getByRole("button", { name: "Hand UP" });
  await expect(up).toBeVisible();
  await up.focus();
  await alice.keyboard.press(" ");
  await expect(vote(st)).toContainText(/1 vote\s+in favor/);
  await expect(up).toHaveAttribute("aria-pressed", "true");
  // and Enter on Hand DOWN takes it back
  const down = vote(alice).getByRole("button", { name: "Hand DOWN" });
  await down.focus();
  await alice.keyboard.press("Enter");
  await expect(vote(st)).toContainText(/0 votes\s+in favor/);

  // ST: the speed "+" and Close are buttons too
  const faster = vote(st).locator('[data-test="vote-faster"]');
  await expect(faster).toHaveAccessibleName("More time per player");
  await faster.focus();
  await st.keyboard.press("Enter");
  await expect(vote(st)).toContainText("1.1s");
  await vote(st).getByRole("button", { name: "Close" }).focus();
  await st.keyboard.press("Enter");
  await expect(vote(st)).toHaveCount(0);
  await expect(vote(alice)).toHaveCount(0);
});

test("Space on a focused button presses it, without raising your hand", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice"]);
  const alice = await joinByLink(browser, link, "Alice");
  await claimSeat(alice, "Alice");

  const toggle = alice.locator('[data-test="menu-toggle"]');
  await toggle.focus();
  await alice.keyboard.press(" ");
  await expect(toggle).toHaveAttribute("aria-expanded", "true");
  // Space elsewhere (on the page) still raises the hand
  const raised = (page) => seat(page, "Alice");
  await expect(raised(st)).toHaveAttribute("data-hand", "down");
  await alice.locator("#app").press(" ");
  await expect(raised(st)).toHaveAttribute("data-hand", "up");
  await toggle.focus();
  await alice.keyboard.press(" ");
  await expect(toggle).toHaveAttribute("aria-expanded", "false");
  await expect(raised(st)).toHaveAttribute("data-hand", "up");
});

test("the edition and roles modals work by keyboard (#247)", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Ann", "Ben", "Cal", "Dee", "Eve"]);
  const app = st.locator("#app");
  const modal = st.getByRole("dialog");

  // editions: the custom entry, its buttons and Back, all without a click
  await app.press("2");
  await expect(modal).toBeVisible();
  await tabTo(st, modal.locator('[data-test="edition-custom"]'));
  await st.keyboard.press("Enter");
  await expect(modal.getByRole("heading").first()).toContainText("custom");
  const back = modal.getByRole("button", { name: "Back" });
  await tabTo(st, modal.getByRole("button", { name: "Upload JSON" }));
  await tabTo(st, modal.locator('[data-test="custom-script"]').first());
  await tabTo(st, back);
  await st.keyboard.press(" ");
  await expect(modal.getByRole("heading").first()).toContainText(
    "Select an edition",
  );
  // Space picks an edition and closes the modal
  const bmr = modal.locator('[data-test="edition-option"].edition-bmr');
  await tabTo(st, bmr);
  await st.keyboard.press(" ");
  await expect(modal).toHaveCount(0);

  // roles: tokens toggle, the buttons work, Escape closes
  await app.press("5");
  await expect(modal).toContainText("Select the characters for 5 players");
  const token = modal.locator('[data-test="roles-option"] .token').first();
  await expect(token).toHaveAttribute("role", "button");
  await expect(token).toHaveAccessibleName(/\S/);
  await tabTo(st, token);
  const pressed = await token.getAttribute("aria-pressed");
  await st.keyboard.press("Enter");
  await expect(token).not.toHaveAttribute("aria-pressed", pressed);
  const shuffle = modal.locator('[data-test="roles-shuffle"]');
  await tabTo(st, shuffle);
  await st.keyboard.press("Enter");
  await expect(modal).toBeVisible();
  await st.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
});

test("the role and reminder modals work by keyboard (#247)", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice"]);
  const alice = seat(st, "Alice");
  const modal = st.getByRole("dialog");

  // the role modal: Escape closes it even from its search field
  const token = alice.locator('[data-test="seat-token"]');
  // the token's menu (#290), then its Change Character
  const openRoleModal = async () => {
    await token.focus();
    await st.keyboard.press("Enter");
    await st.keyboard.press("Tab");
    await expect(
      alice.getByRole("button", { name: "Change Character" }),
    ).toBeFocused();
    await st.keyboard.press("Enter");
  };
  await openRoleModal();
  await expect(modal).toBeVisible();
  const search = modal.locator('[data-test="role-search"]');
  await expect(search).toBeFocused();
  await st.keyboard.type("wash");
  await st.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);

  // reopened: Tab from the search to a character, Enter picks it
  await openRoleModal();
  const option = modal.locator('[data-test="role-option"]').nth(1);
  await expect(option).toHaveAttribute("role", "button");
  await tabTo(st, option);
  const name = await option.getAttribute("aria-label");
  await st.keyboard.press("Enter");
  await expect(modal).toHaveCount(0);
  await expect(token).toHaveAccessibleName(new RegExp(name));

  // the reminder modal: Escape from its search, then Space picks one
  const add = alice.locator('[data-test="reminder-add"]');
  await add.focus();
  await st.keyboard.press("Enter");
  await expect(modal).toBeVisible();
  await expect(modal.locator('[data-test="reminder-search"]')).toBeFocused();
  await st.keyboard.press("Escape");
  await expect(modal).toHaveCount(0);
  await add.focus();
  await st.keyboard.press("Enter");
  const reminder = modal.locator('[data-test="reminder-option"]').first();
  await tabTo(st, reminder);
  await st.keyboard.press(" ");
  await expect(modal).toHaveCount(0);
  await expect(alice.locator('[data-test="reminder"]')).toHaveCount(1);
});
