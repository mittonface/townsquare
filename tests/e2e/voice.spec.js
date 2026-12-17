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
  claimSeat,
  hostSession,
  joinByLink,
  openPerson,
  receivedViews,
  seat,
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

/**
 * Send an engine command over a second socket of the page's own account
 * (the app has no conversation UI yet). `build(view, arg)` turns the
 * member's view into the command; it runs in the page, so it can't use
 * variables from here: pass them as `arg`.
 */
async function sendAs(page, session, build, arg = null) {
  const result = await page.evaluate(
    async ({ session, build, arg }) => {
      const make = new Function("view", "arg", `return (${build})(view, arg)`);
      const url = location.origin.replace(/^http/, "ws") + "/v2/" + session;
      const ws = new WebSocket(url);
      await new Promise((resolve, reject) => {
        ws.onopen = resolve;
        ws.onerror = reject;
      });
      const next = (predicate) =>
        new Promise((resolve) => {
          ws.onmessage = (event) => {
            const message = JSON.parse(event.data);
            if (predicate(message)) resolve(message);
          };
        });
      const first = next((m) => m.t === "view");
      ws.send(JSON.stringify({ t: "join", as: "player" }));
      const { view } = await first;
      const answer = next((m) => m.t === "result");
      const command = make(view, arg);
      ws.send(JSON.stringify({ t: "command", id: 1, command }));
      const result = await answer;
      ws.close();
      return result;
    },
    { session, build: build.toString(), arg },
  );
  expect(result.ok, result.error).toBe(true);
}

/** Press the voice button and wait until joined. */
async function joinVoice(page) {
  await page.locator('[data-test="voice-join"]').click();
  await expect(page.locator('[data-test="voice-status"]')).toHaveAttribute(
    "data-status",
    "on",
  );
}

test("players and the storyteller talk in the square; a private conversation is private", async ({
  browser,
}) => {
  const session = uniqueSessionId();
  const st = await openPerson(browser, "/", {
    name: "Storyteller",
    ...voiceOptions,
  });
  const link = await hostSession(st, session);
  await addPlayers(st, ["Alice", "Bob"]);
  const alice = await joinByLink(browser, link, "Alice", voiceOptions);
  const bob = await joinByLink(browser, link, "Bob", voiceOptions);
  await claimSeat(alice, "Alice");
  await claimSeat(bob, "Bob");

  // offered, but nothing is asked for until someone presses the button
  for (const page of [st, alice, bob]) {
    await expect(page.locator('[data-test="voice-join"]')).toBeVisible();
    expect(await page.evaluate(() => window.__micRequests ?? 0)).toBe(0);
  }

  for (const page of [st, alice, bob]) await joinVoice(page);
  for (const page of [st, alice, bob]) {
    expect(await page.evaluate(() => window.__micRequests)).toBe(1);
  }

  // the town square: everyone hears the other two
  for (const page of [st, alice, bob]) {
    await expect.poll(() => playing(page)).toBe(2);
  }
  // and sees them speaking
  await expect(seat(st, "Alice").locator(".player")).toHaveClass(/speaking/);
  await expect(seat(alice, "Bob").locator(".player")).toHaveClass(/speaking/);

  // mute: Bob's seat stops showing him speaking for the others
  await bob.locator('[data-test="voice-mute"]').click();
  await expect(bob.locator('[data-test="voice-status"]')).toHaveText("Muted");
  await expect(seat(alice, "Bob").locator(".player")).not.toHaveClass(
    /speaking/,
    { timeout: 15_000 },
  );
  await bob.locator('[data-test="voice-mute"]').click();
  await expect(bob.locator('[data-test="voice-status"]')).toHaveText("Live");

  // Alice takes Bob aside: the storyteller hears neither, they hear each other
  await sendAs(
    alice,
    session,
    (view, bobId) => ({ type: "startConversation", with: [bobId] }),
    bob.account.id,
  );
  await sendAs(bob, session, (view) => ({
    type: "respondToInvite",
    invite: view.conversations.invites.find((i) => i.to === view.me.id).id,
    accept: true,
  }));
  await expect.poll(() => playing(st)).toBe(0);
  await expect.poll(() => playing(alice)).toBe(1);
  await expect.poll(() => playing(bob)).toBe(1);
  await expect(seat(st, "Alice").locator(".player")).not.toHaveClass(
    /speaking/,
  );
  await expect(seat(st, "Bob").locator(".player")).not.toHaveClass(/speaking/);
  await expect(seat(bob, "Alice").locator(".player")).toHaveClass(/speaking/);

  // back to the square: everyone again
  await sendAs(alice, session, () => ({ type: "leaveConversation" }));
  for (const page of [st, alice, bob]) {
    await expect.poll(() => playing(page)).toBe(2);
  }

  // Bob becomes a storyteller and the storyteller steps down to spectate:
  // the server removes the old speaker from the room and their client does
  // not rejoin by itself (that would link the new listener id to them);
  // pressing the button again joins as a hidden listener
  await sendAs(
    st,
    session,
    (view, id) => ({
      type: "requestPromotion",
      member: id,
    }),
    bob.account.id,
  );
  await sendAs(bob, session, (view) => ({
    type: "respondToPromotion",
    request: view.requests.find((r) => r.to === view.me.id).id,
    accept: true,
  }));
  await sendAs(st, session, () => ({ type: "stepDown" }));
  await expect(st.locator('[data-test="voice-join"]')).toBeVisible();
  await expect.poll(() => playing(st)).toBe(0);
  await expect.poll(() => playing(alice)).toBe(1);
  // no listener id in the players' lists until the spectator joins voice
  const listeners = (page) =>
    receivedViews(page)
      .at(-1)
      .voice.hearers.filter((id) => id.startsWith("listener:"));
  expect(listeners(alice)).toEqual([]);
  await joinVoice(st);
  await expect.poll(() => listeners(alice).length).toBe(1);
  await expect(st.locator('[data-test="voice-mute"]')).toHaveCount(0);
  await expect(st.locator('[data-test="voice-status"]')).toHaveText(
    "Listening",
  );
  await expect.poll(() => playing(st)).toBe(2);
  await expect.poll(() => playing(alice)).toBe(1);
  await expect.poll(() => playing(bob)).toBe(1);

  // leaving voice stops the audio and releases the microphone
  await alice.locator('[data-test="voice-leave"]').click();
  await expect(alice.locator('[data-test="voice-join"]')).toBeVisible();
  expect(await playing(alice)).toBe(0);
  await expect.poll(() => playing(st)).toBe(1);

  for (const page of [st, alice, bob]) expect(page.pageErrors).toEqual([]);
});
