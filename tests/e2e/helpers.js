// Shared helpers for the multiplayer e2e tests.
// These drive the app only through what a user can see and do (menus,
// keyboard shortcuts, native dialogs), so they should survive a rewrite of
// the socket layer.
const crypto = require("crypto");
const { expect } = require("@playwright/test");

/**
 * A channel name that won't collide with other tests or runs.
 * The app lowercases channel names, strips non-alphanumerics and truncates
 * them to 10 characters, so the random part has to fit in that.
 */
function uniqueSessionId() {
  const random = Array.from(crypto.randomBytes(7), (b) =>
    (b % 36).toString(36),
  ).join("");
  return `e2e${random}`;
}

/**
 * Open the app in a fresh, isolated browser context (one per person).
 * Native dialogs are answered from a per-page queue (see `answerNext`);
 * anything not queued is accepted with its default value.
 */
async function openPerson(browser, hash = "") {
  // hosting copies the player link to the clipboard
  const context = await browser.newContext({
    permissions: ["clipboard-read", "clipboard-write"],
  });
  // keep tests hermetic: only talk to localhost (no analytics, web fonts, ...)
  await context.route(/^https?:\/\/(?!localhost)/, (route) => route.abort());
  // Cut the webpack-dev-server live-reload socket: a rebuild (e.g. someone
  // editing src during a run) must not reload pages mid-test.
  await context.routeWebSocket(
    // (game channels are always /<channel>/<player>, never just /ws)
    (url) => url.pathname === "/ws",
    (ws) => ws.close(),
  );
  // The dev server's error/warning overlay would cover the app and swallow
  // clicks; tests assert on the app itself, so keep it out of the way.
  await context.addInitScript(() => {
    const style = document.createElement("style");
    style.textContent =
      "#webpack-dev-server-client-overlay { display: none !important; }";
    document.addEventListener("DOMContentLoaded", () =>
      document.head.appendChild(style),
    );
  });
  const page = await context.newPage();
  page.dialogAnswers = [];
  page.on("dialog", async (dialog) => {
    const answer = page.dialogAnswers.shift();
    if (answer === false) {
      await dialog.dismiss();
    } else if (dialog.type() === "prompt") {
      await dialog.accept(
        answer === undefined ? dialog.defaultValue() : answer,
      );
    } else {
      await dialog.accept();
    }
  });
  await page.goto(hash ? `/#${hash}` : "/");
  await expect(page.locator("#app")).toBeVisible();
  return page;
}

/** Queue answers for the next native prompt/confirm dialogs on `page`. */
function answerNext(page, ...answers) {
  page.dialogAnswers.push(...answers);
}

/** Press an app keyboard shortcut (handled on #app). */
async function shortcut(page, key) {
  await page.locator("#app").press(key);
}

/** Players in seat order on this client. */
function seats(page) {
  return page.locator("#townsquare .circle > li");
}

/** The seat whose name label is exactly `name`. */
function seat(page, name) {
  return seats(page).filter({
    has: page.locator(".player > div.name > span:first-child", {
      hasText: new RegExp(`^\\s*${name}\\s*$`),
    }),
  });
}

/** The top-right live session indicator (shows the connected player count). */
function sessionIndicator(page) {
  return page.locator("#controls .session");
}

/** Storyteller: host a live session on `sessionId` via the [H] shortcut. */
async function hostSession(page, sessionId) {
  answerNext(page, sessionId);
  await shortcut(page, "h");
  await expect(sessionIndicator(page)).toBeVisible();
  await expect(sessionIndicator(page)).not.toHaveClass(/spectator/);
}

/** Storyteller: add players by name via the [A] shortcut. */
async function addPlayers(page, names) {
  for (const name of names) {
    answerNext(page, name);
    await shortcut(page, "a");
    await expect(seat(page, name)).toHaveCount(1);
  }
}

/** Open the seat's name menu and pick an entry by its text. */
async function seatMenu(page, name, entry) {
  const s = seat(page, name);
  await s.locator(".player > div.name").click();
  const item = s.locator("ul.menu li", { hasText: entry });
  await item.click();
}

/** Player: claim the seat with `name` and wait for it to be marked as theirs. */
async function claimSeat(page, name) {
  // the gamestate (seats) arrives from the host asynchronously
  await expect(seat(page, name)).toHaveCount(1);
  await seatMenu(page, name, "Claim seat");
  await expect(seat(page, name).locator(".player")).toHaveClass(/\byou\b/);
}

/** Text of the character name shown on a seat's token ("" if none). */
async function roleName(seatLocator) {
  const token = seatLocator.locator(".player > .token");
  if (!(await token.locator(".icon").count())) return "";
  return (await token.locator("svg.name text").textContent()).trim();
}

module.exports = {
  uniqueSessionId,
  openPerson,
  answerNext,
  shortcut,
  seats,
  seat,
  sessionIndicator,
  hostSession,
  addPlayers,
  seatMenu,
  claimSeat,
  roleName,
};
