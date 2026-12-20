// The Wraith in voice (#395): the storyteller switches the Wraith to voice
// from its token. At night Alice, the Wraith, listens in hidden from the
// Session panel. The storyteller wakes Bob into a private chat: the Chats
// panel shows the storyteller (only) the catch roll (100%: caught) and a
// Pull in button; Alice's shows she hears that chat, hidden; Bob's shows
// nothing of her, and Cara receives nothing at all. Pulled in, Alice is a
// member of the chat that Bob sees, and is told; when Bob leaves she's back
// in the square, listening hidden again.
//
// With a LiveKit server (E2E_LIVEKIT_URL, see voice.spec.js) it also checks
// the voices themselves: hidden, Alice hears the chat through her second
// connection while Bob hears only the storyteller; pulled in, Bob hears her.
const { test, expect } = require("@playwright/test");
const {
  addPlayers,
  answerChatInvite,
  answerDialog,
  claimSeat,
  closePeople,
  hostSession,
  joinByLink,
  openPerson,
  openPlaces,
  receivedViews,
  seat,
  sessionIndicator,
  shortcut,
  startChat,
  toast,
  tokenMenu,
  uniqueSessionId,
} = require("./helpers");

const SHOTS = process.env.E2E_SCREENSHOTS;
const LIVEKIT = !!process.env.E2E_LIVEKIT_URL;

test.afterEach(({ browser }) => closePeople(browser));

async function shot(page, name) {
  if (!SHOTS) return;
  await page.bringToFront();
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

/** Each page's microphone is a 440 Hz tone (see voice.spec.js). */
function fakeMicrophone() {
  const sources = [];
  const edges = new Map();
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to, ...rest) {
    if (!edges.has(this)) edges.set(this, new Set());
    edges.get(this).add(to);
    return connect.call(this, to, ...rest);
  };
  const createSource = AudioContext.prototype.createMediaStreamSource;
  AudioContext.prototype.createMediaStreamSource = function (stream) {
    const node = createSource.call(this, stream);
    sources.push({ node, stream, context: this });
    return node;
  };
  const reach = (node, destination, seen = new Set()) => {
    if (node === destination) return 1;
    if (seen.has(node)) return 0;
    seen.add(node);
    const own = node instanceof GainNode ? node.gain.value : 1;
    let best = 0;
    for (const to of edges.get(node) ?? []) {
      best = Math.max(best, reach(to, destination, seen));
    }
    return own * best;
  };
  window.__audible = () =>
    sources.filter(
      ({ node, stream, context }) =>
        context.state === "running" &&
        stream.getAudioTracks().some((t) => t.readyState === "live") &&
        reach(node, context.destination) > 0.01,
    ).length;
  navigator.mediaDevices.getUserMedia = async () => {
    const context = new AudioContext();
    const oscillator = context.createOscillator();
    oscillator.frequency.value = 440;
    const destination = context.createMediaStreamDestination();
    oscillator.connect(destination);
    oscillator.start();
    return destination.stream;
  };
}

const voiceOptions = LIVEKIT
  ? { permissions: ["microphone"], initScript: fakeMicrophone }
  : {};

/** How many voices this page plays out loud. */
const audible = (page) => page.evaluate(() => window.__audible?.() ?? 0);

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

test("the Wraith listens in on the storyteller's night chats, hidden, until the storyteller pulls it in", async ({
  browser,
}) => {
  test.setTimeout(180_000);
  const st = await openPerson(browser, "/", {
    name: "Storyteller",
    ...voiceOptions,
  });
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice", "Bob", "Cara"]);
  const alice = await joinByLink(browser, link, "Alice", voiceOptions);
  const bob = await joinByLink(browser, link, "Bob", voiceOptions);
  const cara = await joinByLink(browser, link, "Cara", voiceOptions);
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

  // the storyteller has it play in voice, and sets the chance to 100%
  await seat(st, "Alice").locator('[data-test="seat-token"]').click();
  const style = seat(st, "Alice").locator(
    '[data-test="token-menu-wraith-style"]',
  );
  await expect(style).toHaveText(/Wraith plays on screen/);
  await style.click();
  await seat(st, "Alice").locator('[data-test="seat-token"]').click();
  await expect(style).toHaveAttribute("data-style", "voice");
  await expect(style).toHaveText(/Wraith plays in voice chats/);
  await shot(st, "wraith-395-token-menu");
  await seat(st, "Alice")
    .locator('[data-test="token-menu-wraith-chance"]')
    .click();
  await answerDialog(st, "100");

  await shortcut(st, "n"); // night
  await expect(alice.locator("#app.night")).toHaveCount(1);
  await expect(toast(alice, "listen in on the storyteller")).toBeVisible();
  await expect(toast(bob, "listen in")).toHaveCount(0);

  // whatever Cara receives from now on: nothing
  await cara.waitForTimeout(500);
  const caraBefore = receivedViews(cara).length;
  const bobFramesBefore = bob.wsFrames.length;

  // Alice listens in, hidden
  await sessionIndicator(alice).click();
  const info = alice.locator('[data-test="session-info"]');
  const eyes = info.locator('[data-test="wraith-eyes"]');
  await expect(eyes).toHaveAttribute("data-style", "voice");
  await expect(info).toContainText("Listening in tonight");
  await eyes.locator('[data-test="wraith-eyes-peek"]').click();
  await expect(eyes).toHaveAttribute("data-mode", "peek");
  await expect(eyes.locator('[data-test="wraith-eyes-peek"]')).toHaveText(
    /Hidden/,
  );
  await shot(alice, "wraith-395-listening");
  await sessionIndicator(alice).click();

  // the storyteller wakes Bob into a chat; he joins
  const stPanel = await startChat(st, ["Bob"]);
  await answerChatInvite(bob, true);

  // the storyteller (only) sees the roll and the pull-in
  const note = stPanel.locator('[data-test="wraith-chat-note"]');
  await expect(note).toContainText("Alice (Wraith): listening hidden");
  await expect(note.locator('[data-test="wraith-chat-line"]')).toHaveText(
    /Bob: rolled \d+ against 100%, caught: pull the Wraith in/,
  );
  await expect(note).toHaveAttribute("data-suggest", "true");
  await expect(toast(st, "Wraith: Bob: rolled")).toBeVisible();
  await stPanel.locator('[data-test="place-chat"]').scrollIntoViewIfNeeded();
  await shot(st, "wraith-395-storyteller-chat");

  // Alice knows she hears it, hidden
  const alicePanel = await openPlaces(alice);
  await expect(
    alicePanel.locator('[data-test="wraith-chat-hears"]'),
  ).toBeVisible();
  await shot(alice, "wraith-395-wraith-hears");

  // Bob sees nothing of her
  const bobPanel = await openPlaces(bob);
  await expect(bobPanel.locator('[data-test="wraith-chat"]')).toHaveCount(0);
  await expect(
    bobPanel.locator('[data-test="place-chat"] [data-test="place-member"]'),
  ).toHaveText(["Storyteller", "Bob"]);
  await shot(bob, "wraith-395-woken-player");

  if (LIVEKIT) {
    // the town square at night: Alice hears Cara, and now the chat too,
    // through her hidden connection; Bob only the storyteller
    await expect.poll(() => audible(alice), { timeout: 30_000 }).toBe(3);
    await expect.poll(() => audible(bob), { timeout: 30_000 }).toBe(1);
    await bob.waitForTimeout(2000);
    expect(await audible(bob)).toBe(1);
  }

  // Cara received nothing at all while Alice listened in and Bob was woken
  // (the storyteller's chat aside: she sees "the storyteller is busy")
  for (const view of receivedViews(cara).slice(caraBefore)) {
    expect(view.wraith).toBeNull();
    expect(view.wraithMode).toBeNull();
    expect(view.voice.peek ?? null).toBeNull();
  }
  const bobFrames = bob.wsFrames.slice(bobFramesBefore).join("");
  expect(bobFrames).not.toContain('"checks"');
  expect(bobFrames).not.toContain('"listening"');
  expect(bobFrames).not.toContain('"peek":{');

  // the storyteller pulls her in: Bob sees her, she's told
  const caraBeforePull = receivedViews(cara).length;
  await note.locator('[data-test="wraith-pull-in"]').click();
  await expect(
    bobPanel.locator('[data-test="place-chat"] [data-test="place-member"]'),
  ).toHaveText(["Storyteller", "Bob", "Alice"]);
  await expect(
    toast(alice, "pulled into the storyteller's chat"),
  ).toBeVisible();
  await expect(note).toContainText("Alice (Wraith): pulled in");
  await shot(bob, "wraith-395-pulled-in");
  if (LIVEKIT) {
    await expect.poll(() => audible(bob), { timeout: 30_000 }).toBe(2);
  }
  await cara.waitForTimeout(800);
  expect(receivedViews(cara).length).toBe(caraBeforePull);

  // Bob goes back: so does Alice, hidden again
  await bobPanel.locator('[data-test="chat-leave"]').click();
  await expect(alicePanel.locator('[data-test="place-here"]')).toContainText(
    "the town square",
  );
  await expect(note).toContainText("Alice (Wraith): listening hidden");
  await expect(note.locator('[data-test="wraith-pull-in"]')).toHaveCount(0);
  if (LIVEKIT) {
    // the square: Bob and Cara; the storyteller's empty chat: nothing
    await expect.poll(() => audible(alice), { timeout: 30_000 }).toBe(2);
  }
});
