// Roshambo for the Psychopath (#352): the storyteller starts it from the
// Psychopath's token and clicks the opponent's seat. Both players choose
// Rock / Paper / Scissors; everyone sees who is ready, nobody (the
// storyteller included) sees a choice until both are in, then everyone sees
// both at once. A tie is a new round; the storyteller closes it.
const { test, expect } = require("@playwright/test");
const {
  addPlayers,
  claimSeat,
  hostSession,
  joinByLink,
  openPerson,
  receivedViews,
  seat,
  tokenMenu,
  uniqueSessionId,
  closePeople,
} = require("./helpers");

const SHOTS = process.env.E2E_SCREENSHOTS;

test.afterEach(({ browser }) => closePeople(browser));

const panel = (page) => page.locator('[data-test="roshambo"]');
const side = (page, s) =>
  panel(page).locator(`[data-test="roshambo-side-${s}"]`);
const choose = (page, choice) =>
  panel(page).locator(`[data-test="roshambo-choose-${choice}"]`).click();

/** A script with the Psychopath on it, uploaded as the storyteller would. */
async function loadPsychopathScript(st) {
  await st.locator("#app").press("2");
  const modal = st.getByRole("dialog");
  await modal.locator('[data-test="edition-custom"]').click();
  await modal.locator('input[type="file"]').setInputFiles({
    name: "psycho.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify([
        { id: "_meta", name: "Roshambo test", author: "e2e" },
        "washerwoman",
        "chef",
        "empath",
        "butler",
        "psychopath",
        "imp",
      ]),
    ),
  });
  await expect(modal).toHaveCount(0);
}

test("a roshambo between the Psychopath and an opponent, watched by the town", async ({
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

  // Alice is the Psychopath
  await loadPsychopathScript(st);
  await tokenMenu(st, "Alice", "Change Character");
  await st.getByRole("dialog").getByLabel("Psychopath").click();
  await expect(st.getByRole("dialog")).toHaveCount(0);

  // Start roshambo on her token, then click Bob's seat
  if (SHOTS) {
    await seat(st, "Alice").locator('[data-test="seat-token"]').click();
    await st.waitForTimeout(300); // the fold-out
    await st.screenshot({ path: `${SHOTS}/roshambo-token-menu.png` });
    await st.keyboard.press("Escape");
  }
  await tokenMenu(st, "Alice", "Start roshambo");
  // the other players' seats offer themselves as the opponent
  await expect(
    seat(st, "Cara").locator('[data-test="seat-roshambo"]'),
  ).toBeVisible();
  if (SHOTS) {
    await st.waitForTimeout(300);
    await st.screenshot({ path: `${SHOTS}/roshambo-pick-opponent.png` });
  }
  await seat(st, "Bob").locator('[data-test="seat-roshambo"]').click();
  for (const page of [st, alice, bob, cara]) {
    await expect(side(page, "a")).toContainText("Alice");
    await expect(side(page, "b")).toContainText("Bob");
  }
  // only the two players get the buttons
  await expect(panel(alice).getByRole("button")).toHaveText([
    "Rock",
    "Paper",
    "Scissors",
  ]);
  await expect(panel(bob).getByRole("button")).toHaveText([
    "Rock",
    "Paper",
    "Scissors",
  ]);
  await expect(panel(cara).getByRole("button")).toHaveCount(0);
  await expect(panel(st).locator('[data-test="roshambo-choices"]')).toHaveCount(
    0,
  );
  if (SHOTS) {
    await bob.waitForTimeout(800); // the panel's fade-in
    await bob.screenshot({ path: `${SHOTS}/roshambo-choose.png` });
  }

  // Alice locks in Scissors: everyone sees she is ready, nobody sees what
  await choose(alice, "scissors");
  await expect(
    panel(alice).locator('[data-test="roshambo-mine"]'),
  ).toContainText("You chose Scissors");
  await expect(
    panel(alice).locator('[data-test="roshambo-choices"]'),
  ).toHaveCount(0);
  for (const page of [st, bob, cara]) {
    await expect(
      panel(page).locator('[data-test="roshambo-status-a"]'),
    ).toHaveAttribute("data-chosen", "true");
    await expect(
      panel(page).locator('[data-test="roshambo-reveal-a"]'),
    ).toHaveCount(0);
  }
  if (SHOTS) await st.screenshot({ path: `${SHOTS}/roshambo-waiting-st.png` });
  // not even in what the server sent the storyteller, Bob or Cara
  for (const page of [st, bob, cara]) {
    for (const v of receivedViews(page)) {
      expect(v.roshamboChoice).toBeNull();
      expect(JSON.stringify(v)).not.toContain("scissors");
    }
  }

  // Bob picks Scissors too: a tie, revealed to all, and round 2
  await choose(bob, "scissors");
  for (const page of [st, alice, bob, cara]) {
    await expect(
      panel(page).locator('[data-test="roshambo-reveal-a"]'),
    ).toHaveAttribute("data-choice", "scissors");
    await expect(
      panel(page).locator('[data-test="roshambo-reveal-b"]'),
    ).toHaveAttribute("data-choice", "scissors");
    await expect(
      panel(page).locator('[data-test="roshambo-result"]'),
    ).toHaveText("A tie! Choose again.");
    await expect(
      panel(page).locator('[data-test="roshambo-round"]'),
    ).toHaveText("round 2");
  }

  // round 2: Bob first this time; Alice's Rock beats his Scissors
  await choose(bob, "scissors");
  await expect(
    panel(cara).locator('[data-test="roshambo-status-b"]'),
  ).toHaveAttribute("data-chosen", "true");
  await choose(alice, "rock");
  for (const page of [st, alice, bob, cara]) {
    await expect(
      panel(page).locator('[data-test="roshambo-result"]'),
    ).toHaveText("Alice wins!");
    await expect(
      panel(page).locator('[data-test="roshambo-reveal-a"]'),
    ).toHaveAttribute("data-choice", "rock");
  }
  if (SHOTS) {
    await cara.waitForTimeout(1000); // the reveal
    await cara.screenshot({ path: `${SHOTS}/roshambo-result.png` });
  }
  // the app decides no death: Alice and Bob are both alive
  await expect(seat(st, "Bob")).not.toHaveClass(/dead/);
  await expect(seat(st, "Alice")).not.toHaveClass(/dead/);

  // the storyteller closes it, for everyone
  await panel(st).getByRole("button", { name: "Close" }).click();
  for (const page of [st, alice, bob, cara]) {
    await expect(panel(page)).toHaveCount(0);
  }
});
