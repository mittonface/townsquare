// Neighbour envelopes (#333): when two neighbours text each other privately,
// everyone at the table sees a small envelope fly from the sender's seat to
// the recipient's, sized by the message's length bucket. Messages to the
// storyteller never show one.
const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const {
  addPlayers,
  claimSeat,
  hostSession,
  joinByLink,
  openPerson,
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

const threadTab = (panel, name) =>
  panel.locator('[data-test="chat-thread-tab"]', {
    has: panel.page().locator('[data-test="thread-name"]', {
      hasText: new RegExp(`^${name}$`),
    }),
  });

async function post(panel, text) {
  const input = panel.locator('[data-test="chat-input"]');
  await input.fill(text);
  await input.press("Enter");
  await expect(input).toHaveValue("");
}

/** Record every envelope the page ever draws, in window.__envelopes. */
async function recordEnvelopes(page) {
  await page.evaluate(() => {
    window.__envelopes = [];
    new MutationObserver((changes) => {
      for (const change of changes) {
        for (const node of change.addedNodes) {
          if (node.dataset?.test !== "whisper-envelope") continue;
          const { from, to, size, mode } = node.dataset;
          window.__envelopes.push({ from, to, size, mode });
        }
      }
    }).observe(document.body, { childList: true, subtree: true });
  });
}

const recorded = (page) => page.evaluate(() => window.__envelopes);

/**
 * With E2E_SCREENSHOT_DIR set: freeze the flying envelope part-way, take a
 * picture into that directory, then let it land. Best effort (the envelope
 * flies for a second), so never part of what the test checks.
 */
async function snapshotMidFlight(page, name) {
  const dir = process.env.E2E_SCREENSHOT_DIR;
  if (!dir) return;
  await page.evaluate(() => {
    for (const a of document.getAnimations()) {
      if (a.effect?.target?.dataset?.test !== "whisper-envelope") continue;
      a.pause();
      a.currentTime = 450;
    }
  });
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, `${name}.png`) });
  await page.evaluate(() => {
    for (const a of document.getAnimations()) a.play();
  });
}

const seatId = (page, name) => seat(page, name).getAttribute("data-seat");

test("everyone sees an envelope fly between neighbours who text, sized by the message; none for the storyteller", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  // Dan's seat stays empty: Alice and Bob are neighbours, as are Bob and Cara
  await addPlayers(st, ["Alice", "Bob", "Cara", "Dan"]);
  const alice = await joinByLink(browser, link, "Alice");
  const bob = await joinByLink(browser, link, "Bob");
  const cara = await joinByLink(browser, link, "Cara");
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");
  await claimSeat(cara, "Cara");
  const aliceSeat = await seatId(cara, "Alice");
  const bobSeat = await seatId(cara, "Bob");
  for (const page of [st, alice, bob, cara]) await recordEnvelopes(page);

  // Alice tells the storyteller something: nobody sees an envelope
  const alicePanel = await openTextChat(alice);
  await threadTab(alicePanel, "Storyteller").click();
  await post(alicePanel, "I think Bob is the Imp");

  // a short note to Bob: a small envelope, for Cara the onlooker too
  await threadTab(alicePanel, "Bob").click();
  await post(alicePanel, "Psst");
  const small = { from: aliceSeat, to: bobSeat, size: "small", mode: "fly" };
  await expect.poll(() => recorded(cara)).toEqual([small]);
  await snapshotMidFlight(cara, "envelope-small");
  // it lands and goes
  const envelope = cara.locator('[data-test="whisper-envelope"]');
  await expect(envelope).toHaveCount(0);

  // a long answer back: a large envelope
  const bobPanel = await openTextChat(bob);
  await threadTab(bobPanel, "Alice").click();
  await post(
    bobPanel,
    "No way. I'm the Fortune Teller and I checked you and Cara last night: " +
      "a yes. So one of you is the Demon, unless Cara is the red herring. " +
      "Let's talk after the nominations, quietly.",
  );
  const large = { from: bobSeat, to: aliceSeat, size: "large", mode: "fly" };
  await expect.poll(() => recorded(cara)).toEqual([small, large]);
  await snapshotMidFlight(cara, "envelope-large");
  await expect(envelope).toHaveCount(0);

  // the storyteller writes to Alice: still nothing
  const stPanel = await openTextChat(st);
  await threadTab(stPanel, "Alice \\(Storyteller\\)").click();
  await post(stPanel, "Noted");
  await threadTab(alicePanel, "Storyteller").click();
  await expect(alicePanel).toContainText("Noted");

  // everyone, the sender and recipient included, saw exactly the two
  for (const page of [st, alice, bob, cara]) {
    await expect.poll(() => recorded(page)).toEqual([small, large]);
  }

  // a reload doesn't replay them
  await cara.reload();
  await expect(seat(cara, "Alice")).toBeVisible();
  await recordEnvelopes(cara);
  await cara.waitForTimeout(1500);
  expect(await recorded(cara)).toEqual([]);

  // asking the system for less motion: a faint envelope at both seats,
  // motionless, instead
  await cara.emulateMedia({ reducedMotion: "reduce" });
  await threadTab(alicePanel, "Bob").click();
  await post(alicePanel, "ok");
  const blip = { from: aliceSeat, to: bobSeat, size: "small", mode: "blip" };
  await expect.poll(() => recorded(cara)).toEqual([blip, blip]);
  if (process.env.E2E_SCREENSHOT_DIR) {
    await cara.screenshot({
      path: path.join(process.env.E2E_SCREENSHOT_DIR, "envelope-reduced.png"),
    });
  }
  await expect(cara.locator('[data-test="whisper-envelope"]')).toHaveCount(0);
});
