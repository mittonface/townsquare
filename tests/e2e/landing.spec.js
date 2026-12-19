// The landing page (#144): what the app opens on. Signed out: only sign in or
// create an account. Signed in: join a live game by id or link, or host a new
// one. There is no way into the offline grimoire from there.
const { test, expect } = require("@playwright/test");
const {
  SESSION_TTL_MS,
  accountForm,
  addSeat,
  createAccount,
  expectConnected,
  hostSession,
  joinByLink,
  openPerson,
  registerInForm,
  seats,
  sessionIndicator,
  uniqueSessionId,
  closePeople,
} = require("./helpers");

test.afterEach(({ browser }) => closePeople(browser));

const landing = (page) => page.locator('[data-test="landing"]');
const joinInput = (page) => page.locator('[data-test="join-input"]');
const joinButton = (page) => page.locator('[data-test="join-submit"]');
const hostButton = (page) => page.locator('[data-test="host-button"]');
const landingError = (page) => page.locator('[data-test="landing-error"]');

/** Nothing of the game, offline or live, is on the page. */
async function expectNoGrimoire(page) {
  await expect(page.locator('[data-test="townsquare"]')).toHaveCount(0);
  await expect(page.locator('[data-test="controls"]')).toHaveCount(0);
}

test("signed out, the root is only a sign in / register screen", async ({
  browser,
}) => {
  const page = await openPerson(browser, "/", { name: null });
  await expect(landing(page)).toBeVisible();
  await expect(accountForm(page)).toBeVisible();
  await expect(page.locator('[data-test="email"]')).toBeVisible();
  // nothing to join or host, and no grimoire to reach by keyboard either
  await expect(joinInput(page)).toHaveCount(0);
  await expect(hostButton(page)).toHaveCount(0);
  for (const key of ["g", "a", "h", "j"]) await page.keyboard.press(key);
  await expectNoGrimoire(page);
  expect(page.nativeDialogs).toEqual([]);

  // registering signs in, and the page becomes join / host
  await registerInForm(page, "Newcomer");
  await expect(hostButton(page)).toBeVisible();
  await expect(joinInput(page)).toBeVisible();
  await expect(landing(page)).toContainText("Newcomer");
});

test("signed out, signing in with an existing account reaches join / host", async ({
  browser,
}) => {
  const first = await browser.newContext();
  const account = await createAccount(first, "Returning");
  const page = await openPerson(browser, "/", { name: null });
  await page.locator('[data-test="email"]').fill(account.email);
  await page.locator('[data-test="password"]').fill(account.password);
  await page.locator('[data-test="account-submit"]').click();
  await expect(hostButton(page)).toBeVisible();
  await expect(landing(page)).toContainText("Returning");
  await first.close();
});

test("signed in, the root offers join and host and no grimoire", async ({
  browser,
}) => {
  const page = await openPerson(browser, "/", { name: "Reader" });
  await expect(landing(page)).toBeVisible();
  await expect(hostButton(page)).toBeVisible();
  await expect(joinInput(page)).toBeVisible();
  await expect(joinButton(page)).toBeDisabled();
  await expect(accountForm(page)).toHaveCount(0);
  // the offline grimoire's shortcuts do nothing here
  for (const key of ["g", "a", "h", "j", "r"]) await page.keyboard.press(key);
  await expectNoGrimoire(page);
  await expect(page.locator('[data-test="dialog"]')).toHaveCount(0);
});

test("host a new game from the landing page", async ({ browser }) => {
  const st = await openPerson(browser, "/", { name: "Hosty" });
  const id = uniqueSessionId();
  const link = await hostSession(st, id);
  expect(link).toMatch(new RegExp(`/#${id}$`));
  await expectConnected(st, { storyteller: true });
  await expect(landing(st)).toHaveCount(0);
  expect(st.url()).toMatch(new RegExp(`#${id}$`));
});

test("join by a bare id, and by a pasted link", async ({ browser }) => {
  const st = await openPerson(browser, "/", { name: "Hosty" });
  const id = uniqueSessionId();
  const link = await hostSession(st, id);

  const byId = await openPerson(browser, "/", { name: "ById" });
  await joinInput(byId).fill(id.toUpperCase());
  await joinButton(byId).click();
  await expectConnected(byId, { storyteller: false });
  await expect(landing(byId)).toHaveCount(0);
  await expect(sessionIndicator(st)).toHaveText("2");

  const byLink = await openPerson(browser, "/", { name: "ByLink" });
  await joinInput(byLink).fill(`  ${link}  `);
  await byLink.keyboard.press("Enter");
  await expectConnected(byLink, { storyteller: false });
  await expect(sessionIndicator(st)).toHaveText("3");
});

test("joining a session that doesn't exist says so and stays on the landing page", async ({
  browser,
}) => {
  const page = await openPerson(browser, "/", { name: "Lost" });
  await joinInput(page).fill(uniqueSessionId());
  await joinButton(page).click();
  await expect(landingError(page)).toContainText("no live game");
  await expect(landing(page)).toBeVisible();
  await expect(sessionIndicator(page)).toHaveCount(0);
  // and not waiting in the background for a storyteller
  await expect(page).not.toHaveURL(/#/);

  // something that isn't an id or a link
  await joinInput(page).fill("not a session!");
  await joinButton(page).click();
  await expect(landingError(page)).toContainText("isn't a session id");
  // typing again clears the message
  await joinInput(page).fill("abc");
  await expect(landingError(page)).toHaveCount(0);
});

test("a share link to a session that doesn't exist says so after sign in", async ({
  browser,
}) => {
  const page = await openPerson(browser, `/#${uniqueSessionId()}`, {
    name: "Late",
  });
  await expect(landingError(page)).toContainText("no live game");
  await expect(sessionIndicator(page)).toHaveCount(0);
});

test("a session link while signed out: sign in, then land in that session", async ({
  browser,
}) => {
  const st = await openPerson(browser, "/", { name: "Hosty" });
  const link = await hostSession(st, uniqueSessionId());

  // an existing account signs in
  const owner = await browser.newContext();
  const account = await createAccount(owner, "Regular");
  const regular = await openPerson(browser, link, { name: null });
  await expect(accountForm(regular)).toContainText("Sign in to join");
  await expect(sessionIndicator(regular)).toHaveCount(0);
  await regular.locator('[data-test="email"]').fill(account.email);
  await regular.locator('[data-test="password"]').fill(account.password);
  await regular.locator('[data-test="account-submit"]').click();
  await expectConnected(regular, { storyteller: false });
  await expect(landing(regular)).toHaveCount(0);

  // and someone new registers
  const fresh = await openPerson(browser, link, { name: null });
  await expect(accountForm(fresh)).toContainText("Sign in to join");
  await registerInForm(fresh, "Fresh");
  await expectConnected(fresh, { storyteller: false });
  await expect(sessionIndicator(st)).toHaveText("3");
  await owner.close();
});

test("a storyteller hosts an ended game's id again, and a player joins the new game (#281)", async ({
  browser,
}) => {
  test.slow(); // waits out SESSION_TTL (playwright.config.js)
  const st = await openPerson(browser, "/", { name: "Again" });
  const id = uniqueSessionId();
  const link = await hostSession(st, id);
  await expectConnected(st, { storyteller: true });
  const early = await joinByLink(browser, link, "Early");
  await addSeat(st);
  await expect(seats(st)).toHaveCount(1);

  // the game ends: everyone leaves, and nobody comes back for SESSION_TTL
  const context = st.context();
  await st.close();
  await early.context().close();
  await new Promise((resolve) => setTimeout(resolve, SESSION_TTL_MS + 3000));

  // a stale link to it says so, and stays on the landing page
  const late = await openPerson(browser, `/#${id}`, { name: "Late" });
  await expect(landingError(late)).toContainText("has ended");
  await expect(sessionIndicator(late)).toHaveCount(0);

  // its storyteller hosts the id again: a fresh game, nothing carried over
  const again = await context.newPage();
  await again.goto("/");
  await hostSession(again, id);
  await expectConnected(again, { storyteller: true });
  await expect(landing(again)).toHaveCount(0);
  await expect(seats(again)).toHaveCount(0);

  // and the player who found it ended joins the new game
  await joinInput(late).fill(id);
  await joinButton(late).click();
  await expectConnected(late, { storyteller: false });
  await expect(sessionIndicator(again)).toHaveText("2");
});

// #287: a button's fill is clipped to its padding box, one rounded shape. A
// content-box fill stops short of the rounded ends wherever the button has
// horizontal padding (the landing page's buttons do).
test("a padded button's fill reaches its rounded ends (#287)", async ({
  browser,
}) => {
  const page = await openPerson(browser);
  const host = hostButton(page);
  await expect(host).toBeVisible();
  const fill = await host.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      clip: style.backgroundClip.split(", "),
      origin: style.backgroundOrigin.split(", "),
      padding: style.paddingLeft,
    };
  });
  expect(fill.padding).not.toBe("0px");
  // the gloss, the fill, then the border-box edge ring
  expect(fill.clip).toEqual(["padding-box", "padding-box", "border-box"]);
  expect(fill.origin.slice(0, 2)).toEqual(["padding-box", "padding-box"]);
});
