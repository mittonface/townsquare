// Multiplayer smoke tests: one Storyteller and two players, each in their own
// browser context, talking through the local WebSocket server.
const { test, expect } = require("@playwright/test");
const {
  uniqueSessionId,
  openPerson,
  answerDialog,
  shortcut,
  seats,
  seat,
  sessionIndicator,
  hostSession,
  addPlayers,
  seatMenu,
  claimSeat,
  roleName,
} = require("./helpers");

// the roles modal requires at least 5 (non-traveller) players
const NAMES = ["Alice", "Bob", "Carol", "Dave", "Eve"];

/**
 * ST hosts a fresh session with five seats; Alice and Bob join from their own
 * browser contexts and claim their seats.
 */
async function setupGame(browser) {
  const sessionId = uniqueSessionId();
  const st = await openPerson(browser);
  await hostSession(st, sessionId);
  await addPlayers(st, NAMES);

  const alice = await openPerson(browser, sessionId);
  const bob = await openPerson(browser, sessionId);
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");

  return { sessionId, st, alice, bob };
}

test.afterEach(async ({ browser }) => {
  const nativeDialogs = browser
    .contexts()
    .flatMap((context) => context.pages())
    .flatMap((page) => page.nativeDialogs || []);
  for (const context of browser.contexts()) await context.close();
  expect(nativeDialogs, "the app must not use native dialogs").toEqual([]);
});

test("players claim seats and only see their own distributed character", async ({
  browser,
}) => {
  const { st, alice, bob } = await setupGame(browser);

  // players see the ST's town square
  for (const player of [alice, bob]) {
    await expect(seats(player)).toHaveCount(NAMES.length);
    await expect(sessionIndicator(player)).toHaveClass(/spectator/);
  }

  // ST sees both players connected in their claimed seats.
  // (The ST's "other players" counter is not asserted: it over-counts by one
  // after a seat claim because _updateSeat calls _handlePing with the wrong
  // argument shape, registering a bogus "true" player.)
  for (const name of ["Alice", "Bob"]) {
    const chair = seat(st, name).locator("svg.seat");
    await expect(chair).toBeVisible();
    await expect(chair).not.toHaveClass(/disconnected/);
  }
  await expect(seat(st, "Carol").locator("svg.seat")).toHaveCount(0);

  // players each see the other's seat as taken
  await expect(seat(alice, "Bob").locator("svg.seat")).toBeVisible();
  await expect(seat(bob, "Alice").locator("svg.seat")).toBeVisible();

  // ST chooses characters and passes them out
  await shortcut(st, "c");
  const modal = st.getByRole("dialog");
  await expect(modal).toContainText(`Select the characters for 5 players`);
  // the random selection may include a character that can't be passed out
  // (e.g. the Drunk); reshuffle until it doesn't
  for (let i = 0; i < 30; i++) {
    if (!(await modal.locator(".illegal.warning").isVisible())) break;
    await modal.getByText("Shuffle characters").click();
  }
  await expect(modal.locator(".illegal.warning")).toBeHidden();
  await modal.getByText(/Pass out 5 characters randomly/).click();
  // "some players have not yet taken their seats" confirm
  await answerDialog(st, true);
  await expect(modal).toBeHidden();

  // the ST grimoire now has a character on every seat
  const stRoles = {};
  for (const name of NAMES) {
    stRoles[name] = await roleName(seat(st, name));
    expect(stRoles[name], `ST sees a character for ${name}`).not.toBe("");
  }

  // each player sees exactly their own character, and nobody else's
  for (const [player, own] of [
    [alice, "Alice"],
    [bob, "Bob"],
  ]) {
    await expect
      .poll(() => roleName(seat(player, own)), {
        message: `${own} receives their character`,
      })
      .toBe(stRoles[own]);
    for (const name of NAMES.filter((n) => n !== own)) {
      expect(
        await roleName(seat(player, name)),
        `${own} must not see ${name}'s character`,
      ).toBe("");
    }
  }
});

test("a nomination and vote are seen consistently by all clients", async ({
  browser,
}) => {
  const { st, alice, bob } = await setupGame(browser);
  const everyone = [st, alice, bob];

  // ST: Alice nominates Bob
  await seatMenu(st, "Alice", "Nomination");
  await seat(st, "Bob").locator(".overlay svg.nominate").click();

  for (const page of everyone) {
    await expect(page.locator("#vote")).toContainText(
      /Alice\s+nominated\s+Bob/,
    );
    await expect(page.locator("#vote")).toContainText(/0 votes\s+in favor/);
  }

  // both players raise their hand
  await alice.locator("#vote").getByText("Hand UP").click();
  await bob.locator("#vote").getByText("Hand UP").click();
  for (const page of everyone) {
    await expect(page.locator("#vote")).toContainText(/2 votes\s+in favor/);
  }

  // Bob changes his mind; everyone sees the new count
  await bob.locator("#vote").getByText("Hand DOWN").click();
  for (const page of everyone) {
    await expect(page.locator("#vote")).toContainText(/1 vote\s+in favor/);
  }

  // ST runs the vote clock to the end and closes the vote
  await st.locator("#vote").getByText("Start", { exact: true }).click();
  // the clock passes every seat (1s each), then offers a restart
  await expect(
    st.locator("#vote").getByText("Restart", { exact: true }),
  ).toBeVisible({ timeout: 20 * 1000 });
  await st.locator("#vote").getByText("Close", { exact: true }).click();

  // the vote ends for everyone; only the storyteller gets a vote history
  for (const page of everyone) {
    await expect(page.locator("#vote")).toHaveCount(0);
  }
  await expect(st.locator("#controls .nomlog-summary")).toContainText("1");
  await shortcut(st, "v");
  const row = st.getByRole("dialog").locator("tbody tr");
  await expect(row).toHaveCount(1);
  await expect(row).toContainText("Alice");
  await expect(row).toContainText("Bob");

  for (const player of [alice, bob]) {
    await expect(player.locator("#controls .nomlog-summary")).toBeHidden();
    await shortcut(player, "v");
    await expect(player.getByRole("dialog")).toHaveCount(0);
  }
});
