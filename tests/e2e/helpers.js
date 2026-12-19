// Shared helpers for the multiplayer e2e tests.
// These drive the app only through what a user can see and do (menus,
// keyboard shortcuts, dialogs, share links). They find things by their
// `data-test` hooks (and roles and labels), never by layout classes or ids,
// so restyling the app doesn't break them. State a test checks is in data
// attributes too: the session indicator's `data-status` (useSession()'s
// connection state) and `data-role`, a seat's `data-mine` and
// `data-speaking`, the menu toggle's `aria-expanded`.
//
// Live games need an account (ADR 0002): each person gets their own, created
// through the real accounts API (`createAccount`) in their own browser
// context, so the context holds its session cookie like a signed-in browser.
const crypto = require("crypto");
const { expect } = require("@playwright/test");

const APP_ORIGIN = `http://localhost:${Number(process.env.E2E_APP_PORT) || 18080}`;
/**
 * The e2e server's SESSION_TTL (playwright.config.js): a live game with
 * nobody connected for this long ends (#145).
 */
const SESSION_TTL_MS = 10 * 1000;
/** Every e2e account's password. */
const PASSWORD = "e2e correct horse battery";

/**
 * A random client address for X-Forwarded-For. The e2e server trusts one
 * proxy (TRUST_PROXY=1), so each registration counts against its own
 * per-IP limit (5 an hour) instead of everyone's.
 */
function randomIp() {
  const b = crypto.randomBytes(3);
  return `10.${b[0]}.${b[1]}.${b[2]}`;
}

/**
 * Register an account through the app's origin (/api, proxied to the game
 * server) in `context`, which then holds its session cookie: the browser is
 * signed in. Resolves to { email, password, displayName, id }.
 */
async function createAccount(context, displayName) {
  const email = `e2e-${crypto.randomBytes(6).toString("hex")}@example.com`;
  const res = await context.request.post(`${APP_ORIGIN}/api/register`, {
    data: { email, password: PASSWORD, displayName },
    headers: { Origin: APP_ORIGIN, "X-Forwarded-For": randomIp() },
  });
  expect(res.status(), await res.text()).toBe(201);
  const { id } = await res.json();
  return { email, password: PASSWORD, displayName, id };
}

/**
 * A session name that won't collide with other tests or runs. Session names
 * are 1 to 10 letters or digits, so the random part has to fit in that.
 */
function uniqueSessionId() {
  const random = Array.from(crypto.randomBytes(7), (b) =>
    (b % 36).toString(36),
  ).join("");
  return `e2e${random}`;
}

/** In the page, before the app loads: the setup (#308) was done here. */
function markMediaSetupDone() {
  try {
    const key = "townsquare.voicePrefs";
    const prefs = JSON.parse(localStorage.getItem(key) || "{}");
    if (!prefs.setupDone) {
      localStorage.setItem(key, JSON.stringify({ ...prefs, setupDone: true }));
    }
  } catch {
    // no storage: the setup shows
  }
}

/**
 * Open the app in a fresh, isolated browser context (one per person), at
 * `url` (a share link, or "/" by default), signed in to a new account named
 * `name` (`name: null` stays signed out). The account is `page.account`.
 *
 * The app uses in-app dialogs (see `answerDialog`). A native browser dialog
 * would be a regression: it is dismissed and recorded in
 * `page.nativeDialogs`, which `test.afterEach` in the specs checks is empty.
 * Uncaught page errors are recorded in `page.pageErrors`, and every text
 * frame the page receives on a WebSocket in `page.wsFrames`. `permissions`
 * are granted to the context on top of the clipboard, and `initScript` runs
 * before the page's own scripts (e.g. a fake microphone). `viewport` overrides the
 * window size (e.g. a phone's). `csp` is a Content-Security-Policy for the
 * app's pages, like the one CloudFront adds in production (vite preview adds
 * none). `mediaSetupDone: false` leaves the private microphone and camera
 * setup (#308) to show before voice first starts.
 */
async function openPerson(
  browser,
  url = "/",
  {
    name = "Storyteller",
    permissions = [],
    initScript = null,
    viewport = null,
    csp = null,
    mediaSetupDone = true,
  } = {},
) {
  // hosting copies the player link to the clipboard
  const context = await browser.newContext({
    permissions: ["clipboard-read", "clipboard-write", ...permissions],
    ...(viewport ? { viewport } : {}),
  });
  if (csp) {
    // as a <meta>, once the page is parsed: it governs what loads after
    // (the bundle itself is same-origin anyway). A header would need the
    // page served by route.fulfill, which Chromium's local network access
    // checks then treat as public and bar from localhost.
    await context.addInitScript((policy) => {
      document.addEventListener("DOMContentLoaded", () => {
        const meta = document.createElement("meta");
        meta.httpEquiv = "Content-Security-Policy";
        meta.content = policy;
        document.head.prepend(meta);
      });
    }, csp);
  }
  // the private microphone and camera setup (#308) shows before voice
  // first starts; tests other than its own have done it already
  if (mediaSetupDone) await context.addInitScript(markMediaSetupDone);
  if (initScript) await context.addInitScript(initScript);
  const account = name === null ? null : await createAccount(context, name);
  // keep tests hermetic: only talk to localhost (no analytics, web fonts, ...)
  await context.route(/^https?:\/\/(?!localhost)/, (route) => route.abort());
  const page = await context.newPage();
  page.account = account;
  page.nativeDialogs = [];
  page.pageErrors = [];
  page.wsFrames = [];
  page.on("dialog", async (dialog) => {
    page.nativeDialogs.push(`${dialog.type()}: ${dialog.message()}`);
    await dialog.dismiss();
  });
  page.on("pageerror", (error) => page.pageErrors.push(error.message));
  page.on("websocket", (ws) => {
    ws.on("framereceived", ({ payload }) => {
      if (typeof payload === "string") page.wsFrames.push(payload);
    });
  });
  await page.goto(url);
  await expect(page.locator("#app")).toBeVisible();
  return page;
}

/** The in-app alert / confirm / prompt dialog. */
function appDialog(page) {
  return page.locator('[data-test="dialog"]');
}

/**
 * Answer the in-app dialog that is open (or about to open) on `page`:
 * `true` or `undefined` presses OK (keeping a prompt's default value),
 * `false` presses Cancel, and a string is typed into a prompt before OK.
 */
async function answerDialog(page, answer) {
  const dialog = appDialog(page);
  await expect(dialog).toBeVisible();
  if (answer === false) {
    await dialog.locator('[data-test="dialog-cancel"]').click();
  } else {
    if (typeof answer === "string") {
      await dialog.locator('[data-test="dialog-input"]').fill(answer);
    }
    await dialog.locator('[data-test="dialog-ok"]').click();
  }
  await expect(dialog).toHaveCount(0);
}

/** Press an app keyboard shortcut (handled on #app). */
async function shortcut(page, key) {
  await page.locator("#app").press(key);
}

/** Players in seat order on this client. */
function seats(page) {
  return page.locator('[data-test="seat"]');
}

/** The seat whose name label is exactly `name`. */
function seat(page, name) {
  return seats(page).filter({
    has: page.locator('[data-test="seat-label"]', {
      hasText: new RegExp(`^\\s*${name}\\s*$`),
    }),
  });
}

/** The top-right live session indicator (shows the connected player count). */
function sessionIndicator(page) {
  return page.locator('[data-test="session-indicator"]');
}

/**
 * Wait until useSession() reports this page connected to the live game, as
 * the storyteller or (`storyteller: false`) as a player.
 */
async function expectConnected(page, { storyteller }) {
  const indicator = sessionIndicator(page);
  await expect(indicator).toHaveAttribute("data-status", "connected");
  await expect(indicator).toHaveAttribute(
    "data-role",
    storyteller ? "storyteller" : "player",
  );
}

/**
 * Open or close the menu (the cog), and wait until it is. The toggle's
 * `aria-expanded` is the menu's state: read it, click if it differs and
 * check it took, retrying the lot, so a toggle already on its way (the
 * intro's Menu button opens it too) can't leave it the wrong way round.
 */
async function setMenuOpen(page, open) {
  const toggle = page.locator('[data-test="menu-toggle"]');
  const want = open ? "true" : "false";
  await expect(async () => {
    if ((await toggle.getAttribute("aria-expanded")) !== want) {
      await toggle.click();
    }
    await expect(toggle).toHaveAttribute("aria-expanded", want, {
      timeout: 1000,
    });
  }).toPass();
}

/**
 * Open the menu on one of its tabs (new-game, during-game or app, #240).
 * Resolves to the menu; its rows are `menu-item-<id>` (src/components/menu/
 * menuRows.ts).
 */
async function openMenu(page, tab) {
  await setMenuOpen(page, true);
  const menu = page.locator('[data-test="menu"]');
  const tabButton = menu.locator(`[data-test="menu-tab-${tab}"]`);
  await tabButton.click();
  await expect(tabButton).toHaveAttribute("aria-pressed", "true");
  return menu;
}

async function closeMenu(page) {
  await setMenuOpen(page, false);
}

/**
 * Open App Settings ([Q], or App > Settings, #309), on `tab` ("general",
 * "user", "chat", "game", "shortcuts", "advanced") if given. Resolves to its
 * content: the tab's panel and the tab strip.
 */
async function openSettings(page, tab) {
  const settings = page.locator('[data-test="settings"]');
  if (!(await settings.isVisible())) await shortcut(page, "q");
  await expect(settings).toBeVisible();
  if (tab) {
    const button = settings.locator(`[data-test="settings-tab-${tab}"]`);
    await button.click();
    await expect(button).toHaveAttribute("aria-selected", "true");
  }
  return settings;
}

/** Close Settings (Escape closes any modal). */
async function closeSettings(page) {
  const settings = page.locator('[data-test="settings"]');
  if (await settings.isVisible()) await shortcut(page, "Escape");
  await expect(settings).toBeHidden();
}

/**
 * Storyteller: open Gather Your Players ([1], or New Game > Gather Your
 * Players, #241). Resolves to the panel.
 */
async function openGather(page) {
  const gather = page.locator('[data-test="gather"]');
  if (!(await gather.isVisible())) await shortcut(page, "1");
  await expect(gather).toBeVisible();
  return gather;
}

/** Close Gather Your Players (Escape closes any modal). */
async function closeGather(page) {
  const gather = page.locator('[data-test="gather"]');
  if (await gather.isVisible()) await shortcut(page, "Escape");
  await expect(gather).toBeHidden();
}

/** Storyteller: one more empty seat (Gather Your Players' Add Seat). */
async function addSeat(page) {
  const count = await seats(page).count();
  const gather = await openGather(page);
  await gather.locator('[data-test="gather-add"]').click();
  await expect(seats(page)).toHaveCount(count + 1);
  await closeGather(page);
}

/**
 * Storyteller: host a live session on `sessionId` with the landing page's
 * "Host a new game" button (where a signed-in person starts). Resolves with
 * the share link the app copied to the clipboard.
 */
async function hostSession(page, sessionId) {
  await page.locator('[data-test="host-button"]').click();
  await answerDialog(page, sessionId);
  await expectConnected(page, { storyteller: true });
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(new RegExp(`#${sessionId}$`));
  return link;
}

/**
 * Player: open the share link in a new browser context, signed in as a new
 * account named `name`, and wait to be in.
 */
async function joinByLink(browser, link, name, options = {}) {
  const page = await openPerson(browser, link, { ...options, name });
  await expectConnected(page, { storyteller: false });
  return page;
}

/** The sign-in / account form. */
function accountForm(page) {
  return page.locator('[data-test="account"]');
}

/**
 * Register through the sign-in form, which must be open (e.g. after opening
 * a share link signed out). The request gets its own X-Forwarded-For, as
 * createAccount's do, so runs don't share the per-IP registration limit.
 */
async function registerInForm(page, displayName) {
  await page.route("**/api/register", (route) =>
    route.continue({
      headers: {
        ...route.request().headers(),
        "x-forwarded-for": randomIp(),
      },
    }),
  );
  const form = accountForm(page);
  await expect(form).toBeVisible();
  await form.locator('[data-test="to-register"]').click();
  const email = `e2e-${crypto.randomBytes(6).toString("hex")}@example.com`;
  await form.locator('[data-test="email"]').fill(email);
  await form.locator('[data-test="password"]').fill(PASSWORD);
  await form.locator('[data-test="display-name"]').fill(displayName);
  await form.locator('[data-test="account-submit"]').click();
  await expect(form).toBeHidden();
  page.account = { email, password: PASSWORD, displayName };
}

/** Open the account settings from Settings. */
async function openAccountSettings(page) {
  const settings = await openSettings(page, "user");
  await settings.locator('[data-test="account-menu"]').click();
  await expect(accountForm(page)).toBeVisible();
  return accountForm(page);
}

/** Reload the page and wait for the live session to resume. */
async function reload(page, { storyteller }) {
  await page.reload();
  await expect(page.locator("#app")).toBeVisible();
  await expectConnected(page, { storyteller });
}

/**
 * Storyteller in a live game: add seats labelled `names`, so tests can find
 * them by name. `addSeat` adds an empty, unnamed seat; "Rename" labels it.
 */
async function addPlayers(page, names) {
  for (const name of names) {
    await addSeat(page);
    const added = seats(page).last();
    await added.locator('[data-test="seat-name"]').click();
    await added
      .locator('[data-test="seat-menu"]')
      .getByRole("button", { name: "Rename" })
      .click();
    await answerDialog(page, name);
    await expect(seat(page, name)).toHaveCount(1);
  }
}

/** Open the seat's name menu and pick an entry by its text. */
async function seatMenu(page, name, entry) {
  const s = seat(page, name);
  await s.locator('[data-test="seat-name"]').click();
  await s
    .locator('[data-test="seat-menu"]')
    .getByRole("button", { name: entry })
    .click();
}

/** Click the seat's token and pick an entry of its token menu (#290). */
async function tokenMenu(page, name, entry) {
  const s = seat(page, name);
  await s.locator('[data-test="seat-token"]').click();
  await s
    .locator('[data-test="token-menu"]')
    .getByRole("button", { name: entry })
    .click();
}

/** Player: claim the seat with `name` and wait for it to be marked as theirs. */
async function claimSeat(page, name) {
  // the seats arrive with the first view from the server
  await expect(seat(page, name)).toHaveCount(1);
  await seatMenu(page, name, "Claim seat");
  await expect(seat(page, name)).toHaveAttribute("data-mine", "true");
}

/** Text of the character name shown on a seat's token ("" if none). */
async function roleName(seatLocator) {
  const name = seatLocator.locator(
    '[data-test="seat-token"] [data-test="token-name"]',
  );
  return ((await name.textContent()) ?? "").trim();
}

/**
 * Storyteller: choose characters for every seat in the roles modal ([5]) and
 * pass them out, which also sends each seated player their own.
 */
async function passOutCharacters(page, playerCount) {
  await shortcut(page, "5");
  const modal = page.getByRole("dialog");
  await expect(modal).toContainText(
    `Select the characters for ${playerCount} players`,
  );
  // the random selection may include a character that can't be passed out
  // (e.g. the Drunk); reshuffle until it doesn't
  for (let i = 0; i < 30; i++) {
    if (!(await modal.locator('[data-test="illegal-warning"]').isVisible())) {
      break;
    }
    await modal.getByText("Shuffle characters").click();
  }
  await expect(modal.locator('[data-test="illegal-warning"]')).toBeHidden();
  await modal
    .getByText(new RegExp(`Pass out ${playerCount} characters randomly`))
    .click();
  // "some players have not yet taken their seats" confirm
  await answerDialog(page, true);
  await expect(modal).toBeHidden();
}

/** A toast (dialog.toast) whose text contains `text`. */
function toast(page, text) {
  return page.locator('[data-test="toast"]', { hasText: text });
}

/**
 * Open the Chats panel (the "Voice" tab at the left edge) if it isn't open,
 * and return it.
 */
async function openPlaces(page) {
  // the VOICE tab's panel, docked or floating (#148)
  const panel = page.locator('[data-test="places"]');
  if (!(await panel.isVisible())) {
    await page.locator('[data-test="panel-toggle"]').click();
  }
  await expect(panel).toBeVisible();
  return panel;
}

/**
 * Open the text chat panel (the TEXT tab at the left edge, #148) if it
 * isn't open, and return it.
 */
async function openTextChat(page) {
  const panel = page.locator('[data-test="chat-panel"]');
  if (!(await panel.isVisible())) {
    await page.locator('[data-test="chat-toggle"]').click();
  }
  await expect(panel).toBeVisible();
  return panel;
}

/** The private chat in the places panel whose members include `name`. */
function chatWith(panel, name) {
  return panel.locator('[data-test="place-chat"]', {
    has: panel.page().locator('[data-test="place-members"]', {
      hasText: name,
    }),
  });
}

/**
 * Start a private chat from the places panel: "Request Private Chat" turns on
 * invite mode, and the speech bubble above each seat in `names` invites them.
 */
async function startChat(page, names) {
  const panel = await openPlaces(page);
  await panel.locator('[data-test="chat-start"]').click();
  for (const name of names) {
    await seat(page, name).locator('[data-test="seat-invite-voice"]').click();
    await expect(
      seat(page, name).locator('[data-test="seat-invite-voice"]'),
    ).toHaveCount(0);
  }
  await panel.locator('[data-test="chat-start"]').click();
  await expect(page.locator('[data-test="seat-invite"]')).toHaveCount(0);
  return panel;
}

/** Accept (or reject) the first Chat Request waiting in the places panel. */
async function answerChatInvite(page, accept = true) {
  const panel = await openPlaces(page);
  const rows = panel.locator('[data-test="chat-request-row"]');
  const before = await rows.count();
  await rows
    .first()
    .locator(
      accept
        ? '[data-test="chat-invite-accept"]'
        : '[data-test="chat-invite-decline"]',
    )
    .click();
  await expect(rows).toHaveCount(before - 1);
  return panel;
}

/** The views (GameView) this page received from the server, in order. */
function receivedViews(page) {
  return page.wsFrames
    .map((frame) => JSON.parse(frame))
    .filter((message) => message.t === "view")
    .map((message) => message.view);
}

/**
 * For `test.afterEach`: close every browser context the test opened, then
 * check that none of `openPerson`'s pages met a native dialog or an uncaught
 * error. Every spec closes its contexts this way, so a test never inherits
 * another test's pages (the browser is shared by the tests a worker runs) and
 * is never blamed for them. A page not made by `openPerson` (e.g. from
 * `context.newPage()`) records nothing: its `pageErrors` is Playwright's own
 * method, not our list.
 */
async function closePeople(browser) {
  const pages = browser.contexts().flatMap((context) => context.pages());
  const recorded = (key) =>
    pages.flatMap((page) => (Array.isArray(page[key]) ? page[key] : []));
  const nativeDialogs = recorded("nativeDialogs");
  const pageErrors = recorded("pageErrors");
  for (const context of browser.contexts()) await context.close();
  expect(nativeDialogs, "the app must not use native dialogs").toEqual([]);
  expect(pageErrors, "no uncaught errors").toEqual([]);
}

module.exports = {
  PASSWORD,
  SESSION_TTL_MS,
  createAccount,
  accountForm,
  registerInForm,
  openAccountSettings,
  uniqueSessionId,
  openPerson,
  closePeople,
  appDialog,
  answerDialog,
  shortcut,
  seats,
  seat,
  sessionIndicator,
  expectConnected,
  openMenu,
  closeMenu,
  setMenuOpen,
  openSettings,
  closeSettings,
  addSeat,
  openGather,
  closeGather,
  hostSession,
  joinByLink,
  reload,
  addPlayers,
  seatMenu,
  tokenMenu,
  claimSeat,
  roleName,
  passOutCharacters,
  receivedViews,
  toast,
  openPlaces,
  openTextChat,
  chatWith,
  startChat,
  answerChatInvite,
};
