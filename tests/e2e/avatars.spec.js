// Custom avatars (#150) in the account window: pick a built-in, upload an
// animated GIF, and the storyteller's live game gets the change at once.
// The seat cards that show avatars come with #148; until then this checks
// the views the storyteller's page receives.
const { test, expect } = require("@playwright/test");
const sharp = require("sharp");
const {
  hostSession,
  joinByLink,
  openAccountSettings,
  openPerson,
  receivedViews,
  toast,
  uniqueSessionId,
  closePeople,
} = require("./helpers");

test.afterEach(({ browser }) => closePeople(browser));

/** A small animated GIF: three solid frames. */
async function animatedGif() {
  const frames = await Promise.all(
    [
      { r: 200, g: 30, b: 30 },
      { r: 30, g: 200, b: 30 },
      { r: 30, g: 30, b: 200 },
    ].map((background) =>
      sharp({
        create: {
          width: 120,
          height: 90,
          channels: 4,
          background: { ...background, alpha: 1 },
        },
      })
        .png()
        .toBuffer(),
    ),
  );
  return sharp(frames, { join: { animated: true } })
    .gif({ delay: [200, 200, 200], loop: 0 })
    .toBuffer();
}

/** The avatar the storyteller's latest view gives the member named `name`. */
function avatarSeenBy(page, name) {
  const views = receivedViews(page);
  const view = views[views.length - 1];
  return view?.members.find((m) => m.name === name)?.avatar ?? null;
}

test("choose a built-in, then upload an animated image; the game sees both", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  const alice = await joinByLink(browser, link, "Alice");

  const form = await openAccountSettings(alice);
  const preview = form.locator('[data-test="avatar-preview"]');
  // no avatar yet: her initial
  await expect(preview.locator('[data-test="avatar-default"]')).toHaveText("A");

  // a built-in
  await form.locator('[data-test="builtin-fox"]').click();
  await expect(toast(alice, "Avatar saved")).toBeVisible();
  await expect(form.locator('[data-test="builtin-fox"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(preview.locator("img")).toHaveAttribute(
    "src",
    "/static/avatars/fox.svg",
  );
  await expect
    .poll(() => avatarSeenBy(st, "Alice")?.src)
    .toBe("/static/avatars/fox.svg");

  // an upload: re-encoded by the server and served from the site's origin
  await form.locator('[data-test="avatar-file"]').setInputFiles({
    name: "me.gif",
    mimeType: "image/gif",
    buffer: await animatedGif(),
  });
  const img = preview.locator("img");
  await expect(img).toHaveAttribute("src", /^\/avatars\/[0-9a-f]{32}\.webp$/);
  const src = await img.getAttribute("src");
  await expect
    .poll(() => img.evaluate((el) => el.complete && el.naturalWidth))
    .toBe(90);
  await expect(form.locator('[data-test="builtin-fox"]')).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expect.poll(() => avatarSeenBy(st, "Alice")?.src).toBe(src);
  expect(avatarSeenBy(st, "Alice").still).toBe(
    src.replace(".webp", "-still.webp"),
  );

  // reduced motion: the preview shows the still first frame
  await alice.emulateMedia({ reducedMotion: "reduce" });
  await expect
    .poll(() =>
      img.evaluate((el) => el.currentSrc && new URL(el.currentSrc).pathname),
    )
    .toBe(src.replace(".webp", "-still.webp"));

  // and removing it goes back to the default, for the game too
  await form.locator('[data-test="remove-avatar"]').click();
  await expect(preview.locator('[data-test="avatar-default"]')).toBeVisible();
  await expect.poll(() => avatarSeenBy(st, "Alice")).toBeNull();
});

test("a file that isn't an image is refused with a plain explanation", async ({
  browser,
}) => {
  const st = await openPerson(browser);
  const link = await hostSession(st, uniqueSessionId());
  const bob = await joinByLink(browser, link, "Bob");
  const form = await openAccountSettings(bob);
  await form.locator('[data-test="avatar-file"]').setInputFiles({
    name: "notes.png",
    mimeType: "image/png",
    buffer: Buffer.from("definitely not a picture"),
  });
  await expect(form.locator('[data-test="account-error"]')).toContainText(
    "isn't a PNG, JPEG, GIF or WebP image",
  );
});
