// Multiplayer tests: one Storyteller and two players, each in their own
// browser context and signed in to their own account, playing a live game
// through the local server (/v2).
const { test, expect } = require("@playwright/test");
const {
  PASSWORD,
  accountForm,
  appDialog,
  expectConnected,
  openAccountSettings,
  openMenu,
  closeMenu,
  toast,
  answerDialog,
  registerInForm,
  uniqueSessionId,
  openPerson,
  shortcut,
  seats,
  sessionIndicator,
  seat,
  hostSession,
  joinByLink,
  reload,
  addPlayers,
  openGather,
  seatMenu,
  claimSeat,
  roleName,
  passOutCharacters,
  receivedViews,
  closePeople,
} = require("./helpers");

// the roles modal requires at least 5 (non-traveller) players
const NAMES = ["Alice", "Bob", "Carol", "Dave", "Eve"];

/**
 * ST hosts a fresh session from the menu and adds five seats; Alice and Bob
 * open the share link in their own browser contexts, signed in to accounts
 * named Alice and Bob, and claim their seats (which then show the account's
 * display name).
 */
async function setupGame(browser) {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, NAMES);

  const alice = await joinByLink(browser, link, "Alice");
  const bob = await joinByLink(browser, link, "Bob");
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");

  return { link, st, alice, bob };
}

/** The character on every seat, as the storyteller sees it. */
async function grimoire(st) {
  const roles = {};
  for (const name of NAMES) {
    roles[name] = await roleName(seat(st, name));
    expect(roles[name], `ST sees a character for ${name}`).not.toBe("");
  }
  return roles;
}

/** `player` sees their own character (from `roles`) and nobody else's. */
async function expectOnlyOwnCharacter(player, own, roles) {
  await expect
    .poll(() => roleName(seat(player, own)), {
      message: `${own} sees their character`,
    })
    .toBe(roles[own]);
  for (const name of NAMES.filter((n) => n !== own)) {
    expect(
      await roleName(seat(player, name)),
      `${own} must not see ${name}'s character`,
    ).toBe("");
  }
}

/** A claimed seat, as the storyteller sees it: a chair, connected. */
async function expectSeated(st, name) {
  const chair = seat(st, name).locator('[data-test="seat-claimed"]');
  await expect(chair).toBeVisible();
  await expect(chair).toHaveAttribute("data-connected", "true");
}

test.afterEach(({ browser }) => closePeople(browser));

test("players claim seats and only see their own distributed character", async ({
  browser,
}) => {
  const { st, alice, bob } = await setupGame(browser);

  // players see the ST's town square
  for (const player of [alice, bob]) {
    await expect(seats(player)).toHaveCount(NAMES.length);
  }

  // ST sees both players connected in their claimed seats, the rest empty
  await expectSeated(st, "Alice");
  await expectSeated(st, "Bob");
  await expect(
    seat(st, "Carol").locator('[data-test="seat-claimed"]'),
  ).toHaveCount(0);
  // the ST's counter shows everyone connected: the ST and two players
  await expect(sessionIndicator(st)).toHaveText("3");

  // players each see the other's seat as taken
  await expect(
    seat(alice, "Bob").locator('[data-test="seat-claimed"]'),
  ).toBeVisible();
  await expect(
    seat(bob, "Alice").locator('[data-test="seat-claimed"]'),
  ).toBeVisible();

  // ST chooses characters and passes them out
  await passOutCharacters(st, NAMES.length);
  const roles = await grimoire(st);

  // each player sees exactly their own character, and nobody else's
  await expectOnlyOwnCharacter(alice, "Alice", roles);
  await expectOnlyOwnCharacter(bob, "Bob", roles);
});

test("a nomination and vote are seen consistently by all clients", async ({
  browser,
}) => {
  const { st, alice, bob } = await setupGame(browser);
  const everyone = [st, alice, bob];

  // ST: Alice nominates Bob
  await seatMenu(st, "Alice", "Nomination");
  await seat(st, "Bob").locator('[data-test="seat-nominate"]').click();

  for (const page of everyone) {
    await expect(page.locator('[data-test="vote"]')).toContainText(
      /Alice\s+nominated\s+Bob/,
    );
    await expect(page.locator('[data-test="vote"]')).toContainText(
      /0 votes\s+in favor/,
    );
  }

  // both players raise their hand
  await alice.locator('[data-test="vote"]').getByText("Hand UP").click();
  await bob.locator('[data-test="vote"]').getByText("Hand UP").click();
  for (const page of everyone) {
    await expect(page.locator('[data-test="vote"]')).toContainText(
      /2 votes\s+in favor/,
    );
  }

  // Bob changes his mind; everyone sees the new count
  await bob.locator('[data-test="vote"]').getByText("Hand DOWN").click();
  for (const page of everyone) {
    await expect(page.locator('[data-test="vote"]')).toContainText(
      /1 vote\s+in favor/,
    );
  }

  // ST runs the vote clock (on the server) to the end and closes the vote
  await st
    .locator('[data-test="vote"]')
    .getByText("Start", { exact: true })
    .click();
  // the clock passes every seat (1s each), then offers a restart
  await expect(
    st.locator('[data-test="vote"]').getByText("Restart", { exact: true }),
  ).toBeVisible({ timeout: 20 * 1000 });
  await st
    .locator('[data-test="vote"]')
    .getByText("Close", { exact: true })
    .click();

  // the vote ends for everyone; only the storyteller gets a vote history
  for (const page of everyone) {
    await expect(page.locator('[data-test="vote"]')).toHaveCount(0);
  }
  await expect(st.locator('[data-test="vote-history-toggle"]')).toContainText(
    "1",
  );
  await shortcut(st, "v");
  const row = st.getByRole("dialog").locator('[data-test="vote-record"]');
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Alice");
  await expect(row).toContainText("Bob");

  for (const player of [alice, bob]) {
    await expect(
      player.locator('[data-test="vote-history-toggle"]'),
    ).toBeHidden();
    await shortcut(player, "v");
    await expect(player.getByRole("dialog")).toHaveCount(0);
  }
  // and no player ever received it
  for (const player of [alice, bob]) {
    for (const view of receivedViews(player)) {
      expect(view.grimoire).toBeNull();
    }
  }

  // the storyteller ends the game: everyone sees who won (and the history
  // is recorded on the server, which no client ever hears about)
  // (with a modal open no shortcut runs, so Escape closes the history)
  await shortcut(st, "Escape");
  await expect(st.getByRole("dialog")).toHaveCount(0);
  const menu = await openMenu(st, "new-game");
  await menu.locator('[data-test="menu-item-end-game-good"]').click();
  await answerDialog(st, true);
  for (const page of everyone) {
    await expect(page.locator('[data-test="game-result"]')).toHaveText(
      /Good wins/,
    );
  }
  await expect(
    menu.locator('[data-test="menu-item-end-game-evil"]'),
  ).toHaveCount(0);
  for (const player of [alice, bob]) {
    for (const view of receivedViews(player)) {
      expect(view.grimoire).toBeNull();
    }
  }

  // and a new game clears it
  await menu.locator('[data-test="menu-item-new-game"]').click();
  await answerDialog(st, true);
  for (const page of everyone) {
    await expect(page.locator('[data-test="game-result"]')).toHaveCount(0);
  }
});

test("raising a hand with Space votes, locks with the clock, and keeps a secret vote secret (#291)", async ({
  browser,
}) => {
  const { st, alice, bob } = await setupGame(browser);
  const everyone = [st, alice, bob];
  const panel = (page) => page.locator('[data-test="vote"]');
  const space = (page) => page.locator("#app").press(" ");

  // Carol nominates Eve: Alice votes first
  await seatMenu(st, "Carol", "Nomination");
  await seat(st, "Eve").locator('[data-test="seat-nominate"]').click();
  for (const page of everyone) {
    await expect(panel(page)).toContainText(/Carol\s+nominated\s+Eve/);
  }

  // Alice presses Space: her hand is her vote, and everyone sees it
  await space(alice);
  for (const page of everyone) {
    await expect(seat(page, "Alice")).toHaveAttribute("data-hand", "up");
    await expect(panel(page)).toContainText(/1 vote\s+in favor/);
  }

  // the clock passes every seat; then Alice's vote is locked
  await panel(st).getByText("Start", { exact: true }).click();
  await expect(panel(st).getByText("Restart", { exact: true })).toBeVisible({
    timeout: 20 * 1000,
  });
  await space(alice);
  await expect(toast(alice, "this vote is locked")).toBeVisible();
  for (const page of everyone) {
    await expect(seat(page, "Alice")).toHaveAttribute("data-hand", "up");
  }
  await panel(st).getByText("Close", { exact: true }).click();
  await expect(panel(st)).toHaveCount(0);
  const [record] = receivedViews(st).at(-1).grimoire.voteHistory;
  expect(record.count).toBe(1);
  expect(record.voters).toEqual(["Alice"]);
  // and the hand came down with the nomination: no vote, no hand
  for (const page of everyone) {
    await expect(seat(page, "Alice")).toHaveAttribute("data-hand", "down");
  }

  // a secret vote: Bob's hand shows to him and the storyteller only
  // (a cog-menu toggle, #332: its row shows ON)
  const during = await openMenu(st, "during-game");
  const secret = during.locator('[data-test="menu-item-secret-vote"]');
  await secret.click();
  await expect(secret).toHaveAttribute("aria-pressed", "true");
  await expect(secret).toContainText("ON");
  await closeMenu(st);
  await seatMenu(st, "Dave", "Nomination");
  await seat(st, "Carol").locator('[data-test="seat-nominate"]').click();
  await expect(panel(bob)).toContainText(/Dave\s+nominated\s+Carol/);
  await space(bob);
  await expect(seat(bob, "Bob")).toHaveAttribute("data-hand", "up");
  await expect(seat(st, "Bob")).toHaveAttribute("data-hand", "up");
  await expect(panel(st)).toContainText(/1 vote\s+in favor/);
  await expect(seat(alice, "Bob")).toHaveAttribute("data-hand", "down");
  // nothing Alice received says Bob's hand is up
  const secretViews = receivedViews(alice).filter(
    (view) => view.public.nomination && view.public.settings.secretVote,
  );
  expect(secretViews.length).toBeGreaterThan(0);
  for (const view of secretViews) {
    expect(view.ballots.votes).toEqual({});
    for (const s of Object.values(view.public.seatsById)) {
      expect(s.handRaised).toBe(false);
    }
  }
});

test("a dead player's vote spends their ghost vote, for everyone to see (#361)", async ({
  browser,
}) => {
  const { st, alice, bob } = await setupGame(browser);
  const everyone = [st, alice, bob];
  const panel = (page) => page.locator('[data-test="vote"]');
  const ghostVote = (page) =>
    seat(page, "Alice").locator('[data-test="seat-ghost-vote"]');

  // Alice dies: her seat shows a ghost vote
  const shroud = seat(st, "Alice").locator('[data-test="seat-shroud"]');
  await shroud.focus();
  await st.keyboard.press(" ");
  await expect(shroud).toHaveAccessibleName(/Alice is dead/);
  for (const page of everyone) await expect(ghostVote(page)).toBeVisible();

  // Carol nominates Eve; the panel reminds Alice what her vote costs
  await seatMenu(st, "Carol", "Nomination");
  await seat(st, "Eve").locator('[data-test="seat-nominate"]').click();
  await expect(panel(alice)).toContainText("This uses your ghost vote");
  await expect(panel(bob)).not.toContainText("This uses your ghost vote");
  await panel(alice).getByText("Hand UP").click();
  await expect(panel(st)).toContainText(/1 vote\s+in favor/);
  // nothing is spent while the vote runs
  for (const page of everyone) await expect(ghostVote(page)).toBeVisible();

  await panel(st).getByText("Start", { exact: true }).click();
  await expect(panel(st).getByText("Restart", { exact: true })).toBeVisible({
    timeout: 20 * 1000,
  });
  await panel(st).getByText("Close", { exact: true }).click();

  // recorded: the ghost vote is spent, and everyone sees it at once
  for (const page of everyone) {
    await expect(panel(page)).toHaveCount(0);
    await expect(ghostVote(page)).toHaveCount(0);
    await expect(seat(page, "Alice").locator(".player")).toHaveClass(/no-vote/);
  }

  // so on the next execution she can't vote
  await seatMenu(st, "Dave", "Nomination");
  await seat(st, "Carol").locator('[data-test="seat-nominate"]').click();
  await expect(panel(alice)).toContainText(/Dave\s+nominated\s+Carol/);
  await expect(panel(alice).getByText("Hand UP")).toHaveCount(0);
});

test("the storyteller reloads mid-game and keeps seats and characters (#49)", async ({
  browser,
}) => {
  const { st, alice, bob } = await setupGame(browser);
  await passOutCharacters(st, NAMES.length);
  const roles = await grimoire(st);

  await reload(st, { storyteller: true });

  // the grimoire, the claimed seats and the connected players are all back
  await expect(seats(st)).toHaveCount(NAMES.length);
  expect(await grimoire(st)).toEqual(roles);
  await expectSeated(st, "Alice");
  await expectSeated(st, "Bob");
  await expect(
    seat(st, "Carol").locator('[data-test="seat-claimed"]'),
  ).toHaveCount(0);

  // players kept their seats and characters
  for (const [player, own] of [
    [alice, "Alice"],
    [bob, "Bob"],
  ]) {
    await expect(seat(player, own)).toHaveAttribute("data-mine", "true");
    await expectOnlyOwnCharacter(player, own, roles);
  }

  // and the resumed storyteller still runs the game
  await addPlayers(st, ["Frank"]);
  for (const player of [alice, bob]) {
    await expect(seat(player, "Frank")).toHaveCount(1);
  }
});

test("a player reloads and keeps their seat and character", async ({
  browser,
}) => {
  const { st, alice, bob } = await setupGame(browser);
  await passOutCharacters(st, NAMES.length);
  const roles = await grimoire(st);

  await reload(alice, { storyteller: false });

  await expect(seat(alice, "Alice")).toHaveAttribute("data-mine", "true");
  await expectOnlyOwnCharacter(alice, "Alice", roles);
  // the storyteller sees her back in her seat, and nobody else moved
  await expectSeated(st, "Alice");
  await expectSeated(st, "Bob");
  await expect(
    seat(bob, "Alice").locator('[data-test="seat-claimed"]'),
  ).toBeVisible();

  // she can still act as herself: raise and lower her hand in a vote
  await seatMenu(st, "Bob", "Nomination");
  await seat(st, "Alice").locator('[data-test="seat-nominate"]').click();
  await alice.locator('[data-test="vote"]').getByText("Hand UP").click();
  await expect(st.locator('[data-test="vote"]')).toContainText(
    /1 vote\s+in favor/,
  );
});

test("a player's view never contains grimoire data", async ({ browser }) => {
  const { st, alice } = await setupGame(browser);
  await passOutCharacters(st, NAMES.length);
  const roles = await grimoire(st);

  // ST: a demon bluff (in the BLUFFS tab) and a reminder on Bob's seat
  await st.locator('[data-test="bluffs-toggle"]').click();
  await st.locator('[data-test="bluff"]').first().click();
  await st
    .getByRole("dialog")
    .locator('[data-test="role-option"]')
    .first()
    .click();
  await expect(
    st.locator('[data-test="bluff"] .token .icon').first(),
  ).toBeVisible();
  await seat(st, "Bob").hover();
  await seat(st, "Bob")
    .locator('[data-test="reminder-add"]')
    .click({ force: true });
  await st
    .getByRole("dialog")
    .locator('[data-test="reminder-option"]')
    .first()
    .click();
  await expect(seat(st, "Bob").locator('[data-test="reminder"]')).toHaveCount(
    1,
  );
  // ST: run a vote so the history has an entry
  await seatMenu(st, "Alice", "Nomination");
  await seat(st, "Bob").locator('[data-test="seat-nominate"]').click();
  await st
    .locator('[data-test="vote"]')
    .getByText("Close", { exact: true })
    .click();
  await expect(st.locator('[data-test="vote"]')).toHaveCount(0);

  // the DOM: only Alice's own character, no reminders, no bluffs
  await expectOnlyOwnCharacter(alice, "Alice", roles);
  await expect(alice.locator('[data-test="reminder"]')).toHaveCount(0);
  await alice.locator('[data-test="bluffs-toggle"]').click();
  await expect(alice.locator('[data-test="bluffs-panel"]')).toBeVisible();
  await expect(alice.locator('[data-test="bluff"] .token .icon')).toHaveCount(
    0,
  );
  await expect(alice.locator('[data-test="vote-history-toggle"]')).toBeHidden();

  // the wire: every view Alice received has no grimoire, and was told only
  // her own character
  const views = receivedViews(alice);
  expect(views.length).toBeGreaterThan(5);
  const me = views.at(-1).me.id;
  // the member is Alice's account
  expect(me).toBe(alice.account.id);
  for (const view of views) {
    expect(view.me.id).toBe(me);
    expect(view.grimoire).toBeNull();
    expect(Object.keys(view.told).filter((id) => id !== me)).toEqual([]);
  }
  expect(views.at(-1).told[me]).toBeTruthy();
  // no other member's credentials or notebooks either
  for (const frame of alice.wsFrames) {
    expect(frame).not.toMatch(/"secret"/);
  }
});

test("a player signs up from the share link, then renames mid-game and the storyteller sees it", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, NAMES);

  // the link asks a signed-out player to sign in first, then joins
  const alice = await openPerson(browser, link, { name: null });
  await expect(accountForm(alice)).toContainText("Sign in to join");
  await expect(sessionIndicator(alice)).toHaveCount(0);
  await registerInForm(alice, "Alice");
  await expectConnected(alice, { storyteller: false });
  await claimSeat(alice, "Alice");
  await expectSeated(st, "Alice");

  // mid-game: Alice nominates Carol
  await seatMenu(st, "Alice", "Nomination");
  await seat(st, "Carol").locator('[data-test="seat-nominate"]').click();
  await expect(st.locator('[data-test="vote"]')).toContainText(
    /Alice\s+nominated\s+Carol/,
  );

  // Alice changes her display name in her account settings
  const form = await openAccountSettings(alice);
  await form.locator('[data-test="display-name"]').fill("Alicia");
  await form.locator('[data-test="save-name"]').click();
  await expect(
    alice.locator('[data-test="toast"]', { hasText: "Display name saved" }),
  ).toBeVisible();

  // the storyteller's view updates at once: the seat and the nomination
  await expect(seat(st, "Alicia")).toHaveCount(1);
  await expect(seat(st, "Alice")).toHaveCount(0);
  await expectSeated(st, "Alicia");
  await expect(st.locator('[data-test="vote"]')).toContainText(
    /Alicia\s+nominated\s+Carol/,
  );
  // and so does Alice's own, still in her seat
  await expect(seat(alice, "Alicia")).toHaveAttribute("data-mine", "true");
});

test("signing out disconnects from the live game", async ({ browser }) => {
  const { link, st, alice, bob } = await setupGame(browser);
  await expect(sessionIndicator(st)).toHaveText("3");

  // Bob signs out from the menu
  const menu = await openMenu(bob, "app");
  await menu.locator('[data-test="menu-item-logout"]').click();

  // he is back on the landing page's sign in form, told why
  await expect(sessionIndicator(bob)).toHaveCount(0);
  await expect(
    bob.locator('[data-test="toast"]', { hasText: "You were signed out" }),
  ).toBeVisible();
  await expect(bob).not.toHaveURL(/#/);
  await expect(accountForm(bob)).toBeVisible();

  // the storyteller sees him disconnected; his seat is kept
  await expect(sessionIndicator(st)).toHaveText("2");
  await expect(
    seat(st, "Bob").locator('[data-test="seat-claimed"]'),
  ).toHaveAttribute("data-connected", "false");
  await expectSeated(st, "Alice");
  await expect(sessionIndicator(alice)).toHaveAttribute(
    "data-status",
    "connected",
  );

  // his cookie is gone: reloading the share link asks him to sign in again
  await bob.goto(link);
  await bob.reload(); // only the hash changed: load the page again
  await expect(accountForm(bob)).toContainText("Sign in to join");
  await expect(sessionIndicator(bob)).toHaveCount(0);
});

test("a player deletes their account mid-game; the storyteller sees them leave and the game goes on", async ({
  browser,
}) => {
  const { st, alice, bob } = await setupGame(browser);
  await expect(sessionIndicator(st)).toHaveText("3");
  await expectSeated(st, "Bob");

  // Bob deletes his account from the account settings
  const form = await openAccountSettings(bob);
  await form.locator('[data-test="delete-account"]').click();
  const dialog = appDialog(bob);
  await expect(dialog).toContainText("can't be undone");
  const ok = dialog.locator('[data-test="dialog-ok"]');
  // a wrong email keeps it disabled
  await dialog
    .locator('[data-test="dialog-field-email"]')
    .fill("x@example.com");
  await dialog.locator('[data-test="dialog-field-password"]').fill(PASSWORD);
  await expect(ok).toBeDisabled();
  await dialog
    .locator('[data-test="dialog-field-email"]')
    .fill(bob.account.email);
  await ok.click();

  // he is back on the landing page's sign in form, told why
  await expect(dialog).toHaveCount(0);
  await expect(sessionIndicator(bob)).toHaveCount(0);
  await expect(
    bob.locator('[data-test="toast"]', { hasText: "account was deleted" }),
  ).toBeVisible();
  // (the account window fades out first: only the landing page's form is left)
  await expect(accountForm(bob)).toHaveCount(1);
  await expect(accountForm(bob)).toBeVisible();
  await expect(bob.locator('[data-test="landing"]')).toBeVisible();

  // the storyteller sees him leave: his seat is empty again
  await expect(sessionIndicator(st)).toHaveText("2");
  await expect(
    seat(st, "Bob").locator('[data-test="seat-claimed"]'),
  ).toHaveCount(0);
  await expectSeated(st, "Alice");

  // and the game goes on: Alice nominates Carol, and Alice sees it
  await seatMenu(st, "Alice", "Nomination");
  await seat(st, "Carol").locator('[data-test="seat-nominate"]').click();
  await expect(st.locator('[data-test="vote"]')).toContainText(
    /Alice\s+nominated\s+Carol/,
  );
  await expect(alice.locator('[data-test="vote"]')).toContainText(
    /Alice\s+nominated\s+Carol/,
  );
  await expect(sessionIndicator(alice)).toHaveAttribute(
    "data-status",
    "connected",
  );

  // the account is gone: its password no longer signs in
  const origin = new URL(bob.url()).origin;
  const login = await bob.context().request.post(`${origin}/api/login`, {
    data: { email: bob.account.email, password: PASSWORD },
    headers: { Origin: origin },
  });
  expect(login.status()).toBe(401);
});

test("the storyteller adds empty seats; a player claims one and shows their name", async ({
  browser,
}) => {
  // unnamed empty seats show their number (#148): "Seat 2"
  const empty = (page) =>
    seats(page).filter({
      has: page.locator('[data-test="seat-name"][data-unnamed="true"]'),
    });
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());

  // three quick clicks in Gather Your Players, no names typed
  const gather = await openGather(st);
  for (let i = 0; i < 3; i++) {
    await gather.locator('[data-test="gather-add"]').click();
  }
  await expect(gather.locator('[data-test="gather-count"]')).toHaveText(
    "3 seats, 0 claimed",
  );
  await expect(seats(st)).toHaveCount(3);
  await expect(empty(st)).toHaveCount(3);
  await expect(seat(st, "Seat 2")).toHaveCount(1);
  await expect(appDialog(st)).toHaveCount(0);

  // a player joins and takes the second seat with one click
  const zoe = await joinByLink(browser, link, "Zoe");
  await expect(empty(zoe)).toHaveCount(3);
  await expect(seats(zoe).nth(1)).toContainText("Click to claim");
  await seats(zoe).nth(1).locator('[data-test="claim-seat"]').click();

  // everyone sees her account's display name on that seat
  for (const page of [st, zoe]) {
    await expect(seat(page, "Zoe")).toHaveCount(1);
    await expect(seats(page).nth(1)).toContainText("Zoe");
    await expect(empty(page)).toHaveCount(2);
  }
  await expect(seat(zoe, "Zoe")).toHaveAttribute("data-mine", "true");

  // Clear Empty removes empty seats only: Zoe keeps hers, and then it is
  // disabled
  const clearEmpty = gather.locator('[data-test="gather-clear-empty"]');
  await clearEmpty.click();
  await expect(clearEmpty).toBeDisabled();
  await expect(gather.locator('[data-test="gather-count"]')).toHaveText(
    "1 seat, 1 claimed",
  );
  await expect(seats(zoe)).toHaveCount(1);
  await expect(seat(zoe, "Zoe")).toHaveAttribute("data-mine", "true");

  // and she can leave it again
  await seatMenu(zoe, "Zoe", "Leave Seat");
  await expect(empty(st)).toHaveCount(1);
});

test("the Ferryman's token restores every dead player's vote token (#357)", async ({
  browser,
}) => {
  const { st, alice, bob } = await setupGame(browser);
  const everyone = [st, alice, bob];
  const ghostVote = (page, name) =>
    seat(page, name).locator('[data-test="seat-ghost-vote"]');
  const SHOTS = process.env.E2E_SCREENSHOTS;

  // Alice and Carol die, and each spends their ghost vote (a click on it)
  for (const name of ["Alice", "Carol"]) {
    const shroud = seat(st, name).locator('[data-test="seat-shroud"]');
    await shroud.focus();
    await st.keyboard.press(" ");
    await expect(shroud).toHaveAccessibleName(new RegExp(`${name} is dead`));
    await ghostVote(st, name).click();
    await expect(seat(st, name).locator(".player")).toHaveClass(/no-vote/);
  }
  await expect(seat(alice, "Alice").locator(".player")).toHaveClass(/no-vote/);

  // the Ferryman joins the game, and the storyteller clicks its token
  await st.locator('[data-test="npcs-toggle"]').click();
  await st.locator('[data-test="npcs-add"]').click();
  await st.locator(".tokens .token.ferryman").click();
  await st
    .locator('[data-test="npc"][data-role="ferryman"] .token-wrap')
    .click();
  await expect(st.locator('[data-test="npc-menu"]')).toBeVisible();
  if (SHOTS) await st.screenshot({ path: `${SHOTS}/ferryman-menu.png` });
  await st.locator('[data-test="npc-menu-restore-votes"]').click();

  // everyone sees both vote tokens back, and is told
  for (const page of everyone) {
    for (const name of ["Alice", "Carol"]) {
      await expect(seat(page, name).locator(".player")).not.toHaveClass(
        /no-vote/,
      );
      await expect(ghostVote(page, name)).toBeVisible();
    }
    await expect(
      toast(page, "The Ferryman returns the dead's vote tokens"),
    ).toBeVisible();
  }
  if (SHOTS) await alice.screenshot({ path: `${SHOTS}/ferryman-player.png` });
});
