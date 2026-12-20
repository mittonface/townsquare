// The Wraith (#354): Alice is the Wraith. At night she picks her eyes in the
// Session panel: peeking, she sees in its log that Bob was woken, not what
// he was shown; with her eyes open she sees what Cara is shown and answers,
// and (the catch chance at 100%) Cara is told the Wraith saw her wake. The
// storyteller sees all of it in the night log. Bob, another player, receives
// nothing at all while Alice switches her eyes or watches Cara.
const { test, expect } = require("@playwright/test");
const {
  addPlayers,
  answerDialog,
  claimSeat,
  closePeople,
  hostSession,
  joinByLink,
  openPerson,
  receivedViews,
  seat,
  sessionIndicator,
  shortcut,
  toast,
  tokenMenu,
  uniqueSessionId,
} = require("./helpers");

const SHOTS = process.env.E2E_SCREENSHOTS;

test.afterEach(({ browser }) => closePeople(browser));

async function shot(page, name) {
  if (!SHOTS) return;
  await page.bringToFront();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** Load a custom script with the Wraith (an experimental Minion). */
async function loadWraithScript(st) {
  await shortcut(st, "2");
  const modal = st.getByRole("dialog");
  await modal.locator('[data-test="edition-custom"]').click();
  await modal.locator('input[type="file"]').setInputFiles({
    name: "wraith.json",
    mimeType: "application/json",
    buffer: Buffer.from(
      JSON.stringify([
        { id: "_meta", name: "Wraith test" },
        "washerwoman",
        "empath",
        "wraith",
        "imp",
      ]),
    ),
  });
  await expect(modal).toHaveCount(0);
}

/** Wake `name`'s player with the "Use your ability?" card. */
async function wake(st, name) {
  await tokenMenu(st, name, "Wake player");
  const panel = st.locator('[data-test="wake-panel"] .modal');
  await expect(panel).toBeVisible();
  await panel.locator('[data-test="wake-tab-message"]').click();
  await panel.locator('[data-test="wake-add-card-useAbility"]').click();
  await panel.locator('[data-test="wake-send"]').click();
  await expect(panel.locator('[data-test="wake-log"]')).toBeVisible();
  return panel;
}

test("the Wraith peeks and watches wakes from the Session panel; only the woken player learns of a catch", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob", "Cara"]);
  const alice = await joinByLink(browser, link, "Alice");
  const bob = await joinByLink(browser, link, "Bob");
  const cara = await joinByLink(browser, link, "Cara");
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");
  await claimSeat(cara, "Cara");
  await loadWraithScript(st);

  // Alice is the Wraith
  await tokenMenu(st, "Alice", "Change Character");
  await st
    .getByRole("dialog")
    .locator('[data-test="role-option"][aria-label="Wraith"]')
    .click();
  await expect(st.getByRole("dialog")).toHaveCount(0);

  // the storyteller sets the catch chance from her token: 100%, to see one
  await seat(st, "Alice").locator('[data-test="seat-token"]').click();
  const chance = seat(st, "Alice").locator(
    '[data-test="token-menu-wraith-chance"]',
  );
  await expect(chance).toHaveText(/Wraith: eyes closed · catch 7%/);
  await shot(st, "wraith-354-token-menu");
  await chance.click();
  await answerDialog(st, "100");

  await shortcut(st, "n"); // night
  await expect(alice.locator("#app.night")).toHaveCount(1);
  await expect(bob.locator("#app.night")).toHaveCount(1);
  // the Wraith alone is told it may open its eyes
  await expect(toast(alice, "you may open your eyes")).toBeVisible();
  await expect(toast(bob, "you may open your eyes")).toHaveCount(0);

  // whatever Bob receives from now on
  await bob.waitForTimeout(500);
  const bobBefore = receivedViews(bob).length;
  const bobFramesBefore = bob.wsFrames.length;

  // Alice peeks, from the Session panel
  await sessionIndicator(alice).click();
  const info = alice.locator('[data-test="session-info"]');
  const eyes = info.locator('[data-test="wraith-eyes"]');
  await expect(eyes).toHaveAttribute("data-mode", "closed");
  await eyes.locator('[data-test="wraith-eyes-peek"]').click();
  await expect(eyes).toHaveAttribute("data-mode", "peek");
  await bob.waitForTimeout(500);
  expect(receivedViews(bob).length).toBe(bobBefore);
  // Bob's panel has no eyes
  await sessionIndicator(bob).click();
  await expect(bob.locator('[data-test="session-info"]')).toBeVisible();
  await expect(bob.locator('[data-test="wraith-eyes"]')).toHaveCount(0);
  await sessionIndicator(bob).click();

  // Bob is woken: Alice sees who, not what
  await wake(st, "Bob");
  await bob
    .locator('[data-test="wake-overlay"] [data-test="wake-answer-gotIt"]')
    .click();
  const log = info.locator('[data-test="session-log-entry"]');
  await expect(log.first()).toHaveText(/Night 1: Bob was woken/);
  await expect(log.first().locator('[data-test="wake-chip"]')).toHaveCount(0);
  await expect(info).not.toContainText("Use your ability?");
  await shot(alice, "wraith-354-peek");
  // a click beside the Wake panel closes it
  await st
    .locator('[data-test="wake-panel"]')
    .click({ position: { x: 5, y: 5 } });
  await expect(st.locator('[data-test="wake-panel"] .modal')).toHaveCount(0);
  await bob.waitForTimeout(500);
  const bobAnswered = receivedViews(bob).length;

  // Alice opens her eyes; Cara is woken: Alice sees what she's shown
  await eyes.locator('[data-test="wraith-eyes-open"]').click();
  await expect(eyes).toHaveAttribute("data-mode", "open");
  const panel = await wake(st, "Cara");
  await expect(
    info.locator('[data-test="session-log-entry"][data-kind="woken"]').first(),
  ).toContainText("Night 1: Cara was woken");
  await expect(info).toContainText("Use your ability?");

  // caught: Cara is told, Alice isn't
  const overlay = cara.locator('[data-test="wake-overlay"]');
  await expect(overlay.locator('[data-test="wake-wraith-saw"]')).toHaveText(
    /The Wraith saw you wake/,
  );
  await expect(toast(cara, "The Wraith saw you wake")).toBeVisible();
  await expect(toast(alice, "The Wraith saw you wake")).toHaveCount(0);
  await shot(cara, "wraith-354-caught");
  await overlay.locator('[data-test="wake-answer-yes"]').click();
  await expect(
    info.locator('[data-test="session-log-entry"][data-kind="answered"]'),
  ).toContainText("Cara answered");
  await shot(alice, "wraith-354-open-eyes");

  // the storyteller's night log says who the Wraith saw, and the roll
  const notes = panel.locator('[data-test="wake-log-wraith"]');
  await expect(notes).toHaveCount(2);
  await expect(notes.first()).toHaveText(
    /Alice \(Wraith\) watched: rolled \d+ against 100%, caught/,
  );
  await expect(notes.first()).toHaveAttribute("data-caught", "true");
  await expect(notes.last()).toHaveText("Alice (Wraith) peeked");
  await shot(st, "wraith-354-night-log");

  // Bob received nothing while Alice switched her eyes or watched Cara
  await bob.waitForTimeout(1000);
  expect(receivedViews(bob).length).toBe(bobAnswered);
  const frames = bob.wsFrames.slice(bobFramesBefore).join("");
  expect(frames).not.toContain("wraithSaw");
  expect(frames).not.toContain("Use your ability");
  for (const view of receivedViews(bob)) {
    expect(view.wraith).toBeNull();
    expect(view.wraithMode).toBeNull();
    expect(view.wakes.every((w) => w.to === view.me.id)).toBe(true);
  }

  // last, Alice closes her eyes; the storyteller clears the night log: her Log
  // keeps what she saw
  await eyes.locator('[data-test="wraith-eyes-closed"]').click();
  await expect(eyes).toHaveAttribute("data-mode", "closed");
  await panel.locator('[data-test="wake-clear-log"]').click();
  await answerDialog(st, true);
  await expect(panel.locator('[data-test="wake-log-entry"]')).toHaveCount(0);
  await alice.waitForTimeout(500);
  await expect(info.locator('[data-test="session-log-entry"]')).toHaveCount(3);
});
