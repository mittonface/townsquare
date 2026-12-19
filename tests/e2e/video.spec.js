// Cameras (#129) end to end, against a real LiveKit, with Chromium's fake
// camera: the camera button, the cards by the tokens and the storyteller's
// tile; everyone sees everyone by day, wherever they are; at night nobody
// receives any video except the people in a storyteller's private chat; the
// camera choice survives a reload. And #132: a player invites the
// storyteller at night from the storyteller's tile.
//
// "Receives" is measured in WebRTC itself, from the video bytes each page's
// peer connections take in (inbound-rtp), so it checks what LiveKit
// forwards, not just what the page shows.
//
// Needs a LiveKit server, like voice.spec.js: set E2E_LIVEKIT_URL.
const { test, expect } = require("@playwright/test");
const {
  addPlayers,
  answerChatInvite,
  claimSeat,
  hostSession,
  joinByLink,
  openMenu,
  openPerson,
  openPlaces,
  seat,
  seatMenu,
  shortcut,
  startChat,
  uniqueSessionId,
  closePeople,
} = require("./helpers");

test.afterEach(({ browser }) => closePeople(browser));

test.skip(
  !process.env.E2E_LIVEKIT_URL,
  "set E2E_LIVEKIT_URL to a LiveKit server to run the camera tests",
);

/**
 * Before the app loads: the microphone is a tone (the fake audio device
 * doesn't resolve in headless macOS; the fake camera works), and every peer
 * connection is kept for counting video bytes.
 */
function mediaPage() {
  const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    if (!constraints || !constraints.audio) return real(constraints);
    const context = new AudioContext();
    const oscillator = context.createOscillator();
    const destination = context.createMediaStreamDestination();
    oscillator.connect(destination);
    oscillator.start();
    return destination.stream;
  };
  const Real = window.RTCPeerConnection;
  window.__pcs = [];
  window.RTCPeerConnection = function (...args) {
    const pc = new Real(...args);
    window.__pcs.push(pc);
    return pc;
  };
  window.RTCPeerConnection.prototype = Real.prototype;
}

const options = {
  permissions: ["microphone", "camera"],
  initScript: mediaPage,
};

/** Video bytes received so far, per incoming track. */
function videoBytes(page) {
  return page.evaluate(async () => {
    const out = {};
    for (const pc of window.__pcs) {
      if (pc.connectionState === "closed") continue;
      const stats = await pc.getStats();
      stats.forEach((s) => {
        if (s.type === "inbound-rtp" && s.kind === "video") {
          out[s.id] = s.bytesReceived;
        }
      });
    }
    return out;
  });
}

/** How many cameras the page receives now: incoming video that grows. */
async function camerasReceived(page) {
  const before = await videoBytes(page);
  await page.waitForTimeout(1500);
  const after = await videoBytes(page);
  return Object.keys(after).filter((id) => after[id] > (before[id] ?? 0))
    .length;
}

/** Cards and tiles showing a live camera on this page. */
const liveTiles = (page) =>
  page.locator(
    '[data-test="video-tile"][data-live="true"], [data-test="storyteller-tile"][data-live="true"]',
  );

async function inVoice(page) {
  await expect(page.locator('[data-test="voice-status"]')).toHaveAttribute(
    "data-status",
    "on",
  );
}

async function cameraOn(page) {
  const toggle = page.locator('[data-test="voice-camera"]');
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
}

test("cameras: cards by day wherever people are, only a storyteller's chat at night, kept across a reload", async ({
  browser,
}) => {
  test.setTimeout(150_000);
  const st = await openPerson(browser, "/", {
    name: "Storyteller",
    ...options,
  });
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob", "Cara"]);
  const alice = await joinByLink(browser, link, "Alice", options);
  const bob = await joinByLink(browser, link, "Bob", options);
  const cara = await joinByLink(browser, link, "Cara", options);
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");
  await claimSeat(cara, "Cara");
  const everyone = [st, alice, bob, cara];
  for (const page of everyone) await inVoice(page);

  // the storyteller's tile is there before any camera, as a placeholder
  await expect(cara.locator('[data-test="storyteller-tile"]')).toHaveAttribute(
    "data-live",
    "false",
  );
  for (const page of everyone) await cameraOn(page);

  // day: each sees four live cameras (the other three, and their own), and
  // receives the other three
  for (const page of everyone) {
    await expect(liveTiles(page)).toHaveCount(4, { timeout: 30_000 });
    await expect.poll(() => camerasReceived(page), { timeout: 30_000 }).toBe(3);
  }
  await expect(
    seat(cara, "Alice").locator('[data-test="video-tile"]'),
  ).toHaveAttribute("data-live", "true");
  await expect(cara.locator('[data-test="storyteller-tile"]')).toHaveAttribute(
    "data-live",
    "true",
  );

  // Alice and Bob go private: Cara in the square still sees them (video
  // isn't scoped like audio)
  await startChat(alice, ["Bob"]);
  await answerChatInvite(bob);
  await expect.poll(() => camerasReceived(cara), { timeout: 20_000 }).toBe(3);
  // they see each other large in the centre; Cara, in the square, doesn't
  for (const page of [alice, bob]) {
    const focus = page.locator('[data-test="focus-view"]');
    await expect(focus).toHaveAttribute("data-place", "chat");
    await expect(
      focus.locator('[data-test="video-tile"][data-live="true"]'),
    ).toHaveCount(2, { timeout: 20_000 });
  }
  await expect(cara.locator('[data-test="focus-view"]')).toHaveCount(0);

  // night falls; Alice and Bob's chat (players only) ends. Nobody receives
  // any camera
  await shortcut(st, "n");
  for (const page of everyone) {
    await expect.poll(() => camerasReceived(page), { timeout: 20_000 }).toBe(0);
    await expect(
      page.locator('[data-test="video-tile"][data-live="true"]'),
    ).toHaveCount(0);
  }
  // the camera stays wanted, waiting for day
  await expect(alice.locator('[data-test="voice-camera"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );

  // #132: Cara invites the storyteller at night, from the storyteller's tile
  await cara.locator("#app").press("Enter");
  await expect(
    seat(cara, "Alice").locator('[data-test="seat-invite-voice"]'),
  ).toHaveCount(0);
  await cara.locator('[data-test="storyteller-invite-voice"]').click();
  await answerChatInvite(st);
  const caraPanel = await openPlaces(cara);
  await expect(caraPanel.locator('[data-test="place-here"]')).toHaveText(
    "You're in Private chat 1",
  );
  // in the storyteller's chat they see each other; Alice and Bob nothing
  await expect.poll(() => camerasReceived(st), { timeout: 20_000 }).toBe(1);
  await expect.poll(() => camerasReceived(cara), { timeout: 20_000 }).toBe(1);
  await expect.poll(() => camerasReceived(alice), { timeout: 10_000 }).toBe(0);
  await expect(
    cara.locator(
      '[data-test="focus-view"] [data-test="video-tile"][data-live="true"]',
    ),
  ).toHaveCount(2);

  // daybreak: everyone again; Alice reloads and her camera comes back
  await shortcut(st, "n");
  await alice.reload();
  // a reloaded page has had no click yet: voice (and so the camera) starts
  // at the first one (#125)
  await expect(alice.locator('[data-test="voice-status"]')).toHaveCount(1);
  await alice.mouse.click(640, 700);
  await inVoice(alice);
  await expect(alice.locator('[data-test="voice-camera"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  for (const page of [st, bob, cara]) {
    await expect(
      seat(page, "Alice").locator('[data-test="video-tile"]'),
    ).toHaveAttribute("data-live", "true", { timeout: 30_000 });
  }
});

test("the storyteller turns one player's camera off, then everyone's", async ({
  browser,
}) => {
  test.setTimeout(120_000);
  const st = await openPerson(browser, "/", {
    name: "Storyteller",
    ...options,
  });
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob"]);
  const alice = await joinByLink(browser, link, "Alice", options);
  const bob = await joinByLink(browser, link, "Bob", options);
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");
  for (const page of [st, alice, bob]) {
    await inVoice(page);
    await cameraOn(page);
  }
  const aliceCard = seat(bob, "Alice").locator('[data-test="video-tile"]');
  await expect(aliceCard).toHaveAttribute("data-live", "true", {
    timeout: 30_000,
  });

  // one player: from the seat's menu
  await seatMenu(st, "Alice", "Turn Camera Off");
  // her card stays, showing her initial instead (#148)
  await expect(aliceCard).toHaveAttribute("data-live", "false", {
    timeout: 20_000,
  });
  await expect(
    seat(bob, "Alice").locator('[data-test="avatar-default"]'),
  ).toHaveText("A");
  await expect(
    seat(alice, "Bob").locator('[data-test="video-tile"]'),
  ).toHaveAttribute("data-live", "true");
  expect(await camerasReceived(bob)).toBe(1); // the storyteller only

  // everyone: from the menu
  const menu = await openMenu(st, "during-game");
  const cameras = menu.locator('[data-test="menu-item-cameras-allowed"]');
  await expect(cameras).toContainText("ON");
  await cameras.click();
  await expect(cameras).toContainText("OFF");
  for (const page of [st, alice, bob]) {
    await expect.poll(() => camerasReceived(page), { timeout: 20_000 }).toBe(0);
  }
});
