// Voice chat (#38) end to end: a storyteller and two players join the
// session's LiveKit room from the app, hear each other in the town square,
// see who is speaking, and a private conversation cuts the storyteller off
// from the two players' voices.
//
// Needs a LiveKit server: set E2E_LIVEKIT_URL (e.g. ws://localhost:7880)
// and, unless it runs with --dev, E2E_LIVEKIT_API_KEY and
// E2E_LIVEKIT_API_SECRET; playwright.config.js passes them to the game
// server. Skipped without it. Locally:
//
//   docker run --rm -p 7880:7880 -p 7881:7881 -p 7882:7882/udp \
//     livekit/livekit-server:v1.14.1 --dev --bind 0.0.0.0 --node-ip 127.0.0.1
//   E2E_LIVEKIT_URL=ws://localhost:7880 npx playwright test voice
//
// Each page's microphone is a 440 Hz oscillator (Chromium's fake capture
// device doesn't resolve for audio in headless macOS: see
// spikes/livekit/RESULTS.md), so everyone is always "speaking".
const { test, expect } = require("@playwright/test");
const {
  addPlayers,
  answerChatInvite,
  answerDialog,
  claimSeat,
  closeMenu,
  expectConnected,
  hostSession,
  joinByLink,
  openMenu,
  openPerson,
  openPlaces,
  receivedViews,
  seat,
  seatMenu,
  startChat,
  uniqueSessionId,
} = require("./helpers");

test.skip(
  !process.env.E2E_LIVEKIT_URL,
  "set E2E_LIVEKIT_URL to a LiveKit server to run the voice tests",
);

/** getUserMedia returns a tone, so headless browsers have a microphone. */
function fakeMicrophone() {
  const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    if (!constraints || !constraints.audio) return real(constraints);
    const context = new AudioContext();
    const oscillator = context.createOscillator();
    oscillator.frequency.value = 440;
    const destination = context.createMediaStreamDestination();
    oscillator.connect(destination);
    oscillator.start();
    window.__micRequests = (window.__micRequests || 0) + 1;
    return destination.stream;
  };
}

const voiceOptions = {
  permissions: ["microphone"],
  initScript: fakeMicrophone,
};

/** The speakers this page plays: its live <audio> elements. */
function playing(page) {
  return page.evaluate(
    () =>
      [...document.querySelectorAll("audio")].filter((a) =>
        a.srcObject?.getAudioTracks().some((t) => t.readyState === "live"),
      ).length,
  );
}

/** The speakers this page plays out loud: live and not muted. */
function audible(page) {
  return page.evaluate(
    () =>
      [...document.querySelectorAll("audio")].filter(
        (a) =>
          !a.muted &&
          a.srcObject?.getAudioTracks().some((t) => t.readyState === "live"),
      ).length,
  );
}

/** Wait until the page is in voice. */
async function inVoice(page) {
  await expect(page.locator('[data-test="voice-status"]')).toHaveAttribute(
    "data-status",
    "on",
  );
}

test("players and the storyteller talk in the square; a private conversation is private", async ({
  browser,
}) => {
  const st = await openPerson(browser, "/", {
    name: "Storyteller",
    ...voiceOptions,
  });
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob"]);
  const alice = await joinByLink(browser, link, "Alice", voiceOptions);
  const bob = await joinByLink(browser, link, "Bob", voiceOptions);
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");

  // joining the game joined voice: no button, the click that hosted (or,
  // after opening the link, the click that claimed a seat) was enough
  for (const page of [st, alice, bob]) {
    await expect(page.locator('[data-test="voice-join"]')).toHaveCount(0);
    await inVoice(page);
  }
  for (const page of [st, alice, bob]) {
    expect(await page.evaluate(() => window.__micRequests)).toBe(1);
  }

  // the town square: everyone hears the other two
  for (const page of [st, alice, bob]) {
    await expect.poll(() => playing(page)).toBe(2);
  }
  // and sees them speaking
  await expect(seat(st, "Alice")).toHaveAttribute("data-speaking", "true");
  await expect(seat(alice, "Bob")).toHaveAttribute("data-speaking", "true");

  // mute: Bob's seat stops showing him speaking for the others
  await bob.locator('[data-test="voice-mute"]').click();
  await expect(bob.locator('[data-test="voice-status"]')).toHaveText("Muted");
  await expect(seat(alice, "Bob")).not.toHaveAttribute(
    "data-speaking",
    "true",
    { timeout: 15_000 },
  );
  await bob.locator('[data-test="voice-mute"]').click();
  await expect(bob.locator('[data-test="voice-status"]')).toHaveText("Live");

  // the quick toggles next to the cog: the mic toggle shows its state
  const micToggle = bob.locator('[data-test="voice-mute"]');
  await expect(micToggle).toHaveAttribute("aria-pressed", "false");
  await micToggle.focus();
  await bob.keyboard.press("Enter");
  await expect(micToggle).toHaveAttribute("aria-pressed", "true");
  await bob.keyboard.press("Enter");
  await expect(micToggle).toHaveAttribute("aria-pressed", "false");

  // deafen: Alice stops hearing everyone, and her mic is muted too; nobody
  // else's audio changes
  const aliceDeafen = alice.locator('[data-test="voice-deafen"]');
  await expect(aliceDeafen).toHaveAttribute("aria-pressed", "false");
  await aliceDeafen.click();
  await expect(aliceDeafen).toHaveAttribute("aria-pressed", "true");
  await expect(alice.locator('[data-test="voice-mute"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect(alice.locator('[data-test="voice-status"]')).toHaveText("Muted");
  await expect.poll(() => audible(alice)).toBe(0);
  await expect(seat(bob, "Alice")).not.toHaveAttribute(
    "data-speaking",
    "true",
    { timeout: 15_000 },
  );
  await expect.poll(() => audible(bob)).toBe(2);
  await expect.poll(() => audible(st)).toBe(2);
  // she can unmute while staying deafened
  await alice.locator('[data-test="voice-mute"]').click();
  await expect(alice.locator('[data-test="voice-status"]')).toHaveText("Live");
  await expect(aliceDeafen).toHaveAttribute("aria-pressed", "true");
  await expect(seat(bob, "Alice")).toHaveAttribute("data-speaking", "true", {
    timeout: 15_000,
  });
  expect(await audible(alice)).toBe(0);
  // undeafening restores hearing and leaves her mic as she set it
  await aliceDeafen.click();
  await expect(aliceDeafen).toHaveAttribute("aria-pressed", "false");
  await expect.poll(() => audible(alice)).toBe(2);
  await expect(alice.locator('[data-test="voice-status"]')).toHaveText("Live");

  // Alice takes Bob aside from the places panel: the storyteller hears
  // neither, they hear each other
  await startChat(alice, ["Bob"]);
  await answerChatInvite(bob);
  for (const page of [alice, bob]) {
    await expect(page.locator('[data-test="voice-place"]')).toHaveText(
      "Private chat 1",
    );
  }
  await expect.poll(() => playing(st)).toBe(0);
  await expect.poll(() => playing(alice)).toBe(1);
  await expect.poll(() => playing(bob)).toBe(1);
  await expect(seat(st, "Alice")).not.toHaveAttribute("data-speaking", "true");
  await expect(seat(st, "Bob")).not.toHaveAttribute("data-speaking", "true");
  await expect(seat(bob, "Alice")).toHaveAttribute("data-speaking", "true");

  // the mic still works after the move: Bob mutes and Alice stops seeing him
  await bob.locator('[data-test="voice-mute"]').click();
  await expect(bob.locator('[data-test="voice-status"]')).toHaveText("Muted");
  await expect(seat(alice, "Bob")).not.toHaveAttribute(
    "data-speaking",
    "true",
    { timeout: 15_000 },
  );
  await bob.locator('[data-test="voice-mute"]').click();
  await expect(bob.locator('[data-test="voice-status"]')).toHaveText("Live");
  await expect(seat(alice, "Bob")).toHaveAttribute("data-speaking", "true", {
    timeout: 15_000,
  });

  // back to the square: everyone again (Bob, left alone, stays until he
  // leaves too: #188)
  const alicePanel = await openPlaces(alice);
  await alicePanel.locator('[data-test="chat-leave"]').click();
  const bobPanel = await openPlaces(bob);
  await bobPanel.locator('[data-test="chat-leave"]').click();
  for (const page of [st, alice, bob]) {
    await expect.poll(() => playing(page)).toBe(2);
    await expect(page.locator('[data-test="voice-place"]')).toHaveText(
      "Town square",
    );
  }

  // Bob becomes a storyteller and the storyteller steps down to spectate:
  // the server removes the old speaker from the room and their client does
  // not rejoin by itself (that would link the new listener id to them);
  // pressing "rejoin" joins as a hidden listener
  await seatMenu(st, "Bob", "Invite as co-storyteller");
  await bob.locator('[data-test="promotion-accept"]').click();
  await expectConnected(bob, { storyteller: true });
  const menu = await openMenu(st, "new-game");
  await menu.locator('[data-test="menu-item-step-down"]').click();
  await answerDialog(st, true);
  await expectConnected(st, { storyteller: false });
  await closeMenu(st);
  await expect(st.locator('[data-test="voice-rejoin"]')).toBeVisible();
  await expect.poll(() => playing(st)).toBe(0);
  await expect.poll(() => playing(alice)).toBe(1);
  // no listener id in the players' lists until the spectator joins voice
  const listeners = (page) =>
    receivedViews(page)
      .at(-1)
      .voice.hearers.filter((id) => id.startsWith("listener:"));
  expect(listeners(alice)).toEqual([]);
  await st.locator('[data-test="voice-rejoin"]').click();
  await inVoice(st);
  await expect.poll(() => listeners(alice).length).toBe(1);
  await expect(st.locator('[data-test="voice-mute"]')).toBeDisabled();
  await expect(st.locator('[data-test="voice-status"]')).toHaveText(
    "Listening",
  );
  await expect.poll(() => playing(st)).toBe(2);
  await expect.poll(() => playing(alice)).toBe(1);
  await expect.poll(() => playing(bob)).toBe(1);

  // public rooms (#125): Alice walks into the Tower and hears nobody there
  const aliceRooms = await openPlaces(alice);
  await aliceRooms
    .locator('[data-place="tower"] [data-test="room-enter"]')
    .click();
  await expect(alice.locator('[data-test="voice-place"]')).toHaveText("Tower");
  await expect.poll(() => playing(alice)).toBe(0);
  // the storyteller (Bob now) follows, listed like anyone: they hear each
  // other, and the spectator left in the square hears neither
  const bobRooms = await openPlaces(bob);
  await bobRooms
    .locator('[data-place="tower"] [data-test="room-enter"]')
    .click();
  await expect(
    aliceRooms.locator('[data-place="tower"] [data-test="room-occupants"]'),
  ).toHaveText("Alice, Bob");
  await expect.poll(() => playing(bob)).toBe(1);
  await expect.poll(() => playing(alice)).toBe(1);
  await expect(seat(bob, "Alice")).toHaveAttribute("data-speaking", "true");
  await expect.poll(() => playing(st)).toBe(0);
  // the spectator follows (rejoining under a new listener id by itself):
  // hears both, unheard and unseen
  const stRooms = await openPlaces(st);
  await stRooms
    .locator('[data-place="tower"] [data-test="room-enter"]')
    .click();
  await expect(st.locator('[data-test="voice-place"]')).toHaveText("Tower");
  await inVoice(st);
  await expect.poll(() => playing(st)).toBe(2);
  await expect(seat(st, "Alice")).toHaveAttribute("data-speaking", "true");
  await expect.poll(() => listeners(alice).length).toBe(1);
  await expect(
    aliceRooms.locator('[data-place="tower"] [data-test="room-occupants"]'),
  ).toHaveText("Alice, Bob");

  for (const page of [st, alice, bob]) expect(page.pageErrors).toEqual([]);
});
