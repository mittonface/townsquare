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
const fs = require("node:fs");
const path = require("node:path");
const { test, expect } = require("@playwright/test");
const {
  addPlayers,
  answerChatInvite,
  answerDialog,
  claimSeat,
  closeMenu,
  closeSettings,
  expectConnected,
  hostSession,
  joinByLink,
  openMenu,
  openPerson,
  openPlaces,
  openSettings,
  receivedViews,
  seat,
  seatMenu,
  startChat,
  uniqueSessionId,
  closePeople,
} = require("./helpers");

test.afterEach(({ browser }) => closePeople(browser));

test.skip(
  !process.env.E2E_LIVEKIT_URL,
  "set E2E_LIVEKIT_URL to a LiveKit server to run the voice tests",
);

/**
 * getUserMedia returns a tone, so headless browsers have a microphone; and
 * the web audio graph is watched, as remote voices play through it (#306:
 * LiveKit's webAudioMix keeps the <audio> elements muted and plays each
 * voice through its own gain node). `window.__voiceGains()` gives the gain
 * each live remote voice reaches the speakers at.
 */
function fakeMicrophone() {
  const edges = new Map();
  const sources = [];
  const connect = AudioNode.prototype.connect;
  AudioNode.prototype.connect = function (to, ...rest) {
    if (!edges.has(this)) edges.set(this, new Set());
    edges.get(this).add(to);
    return connect.call(this, to, ...rest);
  };
  const disconnect = AudioNode.prototype.disconnect;
  AudioNode.prototype.disconnect = function (to, ...rest) {
    if (to instanceof AudioNode) edges.get(this)?.delete(to);
    else edges.delete(this);
    return disconnect.call(this, to, ...rest);
  };
  const createSource = AudioContext.prototype.createMediaStreamSource;
  AudioContext.prototype.createMediaStreamSource = function (stream) {
    const node = createSource.call(this, stream);
    sources.push({ node, stream, context: this });
    return node;
  };
  /** The gain from `node` to the speakers (0 when it doesn't reach them). */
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
  window.__voiceGains = () =>
    sources
      .filter(
        ({ stream, context }) =>
          context.state === "running" &&
          stream.getAudioTracks().some((t) => t.readyState === "live"),
      )
      .map(({ node, context }) => reach(node, context.destination))
      .filter((gain) => gain > 0.01)
      .map((gain) => Math.round(gain * 100) / 100)
      .sort();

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

/**
 * Chromium's own fake microphone (a beep), which applies the browser's
 * processing switches like a real one, with what the app asks of it
 * recorded: the getUserMedia constraints, the tracks, the applyConstraints
 * calls, and every track swapped under LiveKit's sender (#304, #305).
 */
function recordMicrophone() {
  const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    const stream = await real(constraints);
    if (constraints && constraints.audio) {
      (window.__micConstraints ||= []).push(
        JSON.parse(JSON.stringify(constraints.audio)),
      );
      (window.__micTracks ||= []).push(stream.getAudioTracks()[0]);
    }
    return stream;
  };
  const apply = MediaStreamTrack.prototype.applyConstraints;
  MediaStreamTrack.prototype.applyConstraints = function (constraints) {
    if (this.kind === "audio") (window.__micApplied ||= []).push(constraints);
    return apply.call(this, constraints);
  };
  const replace = RTCRtpSender.prototype.replaceTrack;
  RTCRtpSender.prototype.replaceTrack = function (track) {
    window.__replacedTracks = (window.__replacedTracks || 0) + 1;
    return replace.call(this, track);
  };
}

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
 * The gains this page plays its speakers at, out loud (through the web
 * audio graph, #306), sorted.
 */
function gains(page) {
  return page.evaluate(() => window.__voiceGains());
}

/** How many speakers this page plays out loud. */
async function audible(page) {
  return (await gains(page)).length;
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

test("the microphone's processing changes live, without leaving voice (#304, #305)", async ({
  browser,
}) => {
  const st = await openPerson(browser, "/", {
    name: "Storyteller",
    ...voiceOptions,
  });
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice"]);
  const alice = await joinByLink(browser, link, "Alice", {
    permissions: ["microphone"],
    initScript: recordMicrophone,
  });
  const micWarnings = [];
  alice.on("console", (message) => {
    if (message.type() === "warning" && /microphone/i.test(message.text())) {
      micWarnings.push(message.text());
    }
  });
  await claimSeat(alice, "Alice");
  for (const page of [st, alice]) await inVoice(page);
  await expect.poll(() => playing(st)).toBe(1);
  /** What the browser applies to Alice's live microphone now. */
  const live = () =>
    alice.evaluate(() => {
      const track = window.__micTracks.findLast((t) => t.readyState === "live");
      // none for a moment while a restart gets the new one
      if (!track) return null;
      const s = track.getSettings();
      return {
        echoCancellation: s.echoCancellation,
        noiseSuppression: s.noiseSuppression,
        autoGainControl: s.autoGainControl,
      };
    });
  // the microphone starts with the browser's processing on
  expect(await alice.evaluate(() => window.__micConstraints[0])).toMatchObject({
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  });
  expect(await live()).toEqual({
    echoCancellation: true,
    noiseSuppression: true,
    autoGainControl: true,
  });
  // mark the storyteller's <audio> for Alice: a republish would replace it
  await st.evaluate(() =>
    document.querySelectorAll("audio").forEach((a) => (a.dataset.before = "1")),
  );

  const settings = await openSettings(alice, "chat");
  const noise = settings.locator('[data-test="voice-noise"]');
  await expect(noise).toHaveAttribute("aria-pressed", "true");
  await noise.click();
  await expect(noise).toHaveAttribute("aria-pressed", "false");
  // asked of the live track first: noise suppression and voice isolation off
  await expect
    .poll(() => alice.evaluate(() => (window.__micApplied || []).at(-1)))
    .toMatchObject({ noiseSuppression: false, voiceIsolation: false });
  // and applied, by a restart where the browser ignored that
  await expect.poll(live).toEqual({
    echoCancellation: true,
    noiseSuppression: false,
    autoGainControl: true,
  });
  const requests = await alice.evaluate(() => window.__micConstraints);
  if (requests.length > 1) {
    // a restart keeps every switch, and the same device
    expect(requests.at(-1)).toMatchObject({
      noiseSuppression: false,
      voiceIsolation: false,
      echoCancellation: true,
      autoGainControl: true,
    });
    expect(requests.at(-1).deviceId).toBeTruthy();
  }
  await expect(settings.locator('[data-test="voice-noise-kept"]')).toHaveCount(
    0,
  );

  // the gain: a processor on the published track, swapped in under it
  const replaced = () => alice.evaluate(() => window.__replacedTracks || 0);
  const before = await replaced();
  await settings.locator('[data-test="voice-gain-slider"]').fill("150");
  await expect(settings.locator('[data-test="voice-gain-value"]')).toHaveText(
    "150%",
  );
  await expect.poll(replaced).toBeGreaterThan(before);
  // and the other switches, still without leaving
  await settings.locator('[data-test="voice-echo"]').click();
  await settings.locator('[data-test="voice-agc"]').click();
  await expect.poll(live).toEqual({
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
  });
  await closeSettings(alice);
  expect(micWarnings).toEqual([]);

  // still in voice, still heard on the same track: nothing republished
  await expect(alice.locator('[data-test="voice-status"]')).toHaveText("Live");
  await expect.poll(() => playing(st)).toBe(1);
  expect(
    await st.evaluate(
      () => document.querySelectorAll("audio:not([data-before])").length,
    ),
  ).toBe(0);

  // saved in this browser: a reload keeps them, and the new microphone
  // starts that way
  await alice.reload();
  await inVoice(alice);
  expect(await alice.evaluate(() => window.__micConstraints[0])).toMatchObject({
    echoCancellation: false,
    noiseSuppression: false,
    autoGainControl: false,
    voiceIsolation: false,
  });
  const again = await openSettings(alice, "chat");
  await expect(again.locator('[data-test="voice-noise"]')).toHaveAttribute(
    "aria-pressed",
    "false",
  );
  await expect(again.locator('[data-test="voice-gain-value"]')).toHaveText(
    "150%",
  );
  for (const page of [st, alice]) expect(page.pageErrors).toEqual([]);
});

/**
 * The production CSP (infra/site/cdn.tf) for a local run: its fixed
 * directives as written there (script-src, worker-src, default-src, ...),
 * with connect-src opened for the local game server and LiveKit, and
 * without upgrade-insecure-requests (all http here).
 */
function productionCsp({ wasm = true } = {}) {
  const cdn = fs.readFileSync(
    path.join(__dirname, "../../infra/site/cdn.tf"),
    "utf8",
  );
  const policy = cdn.slice(cdn.indexOf("content_security_policy = join"));
  const fixed = [
    ...policy.matchAll(/"((?:[a-z]+-src|base-uri|form-action) [^"$]*)"/g),
  ]
    .map((m) => m[1])
    .filter((d) => !d.startsWith("connect-src"))
    .map((d) => (wasm ? d : d.replace(" 'wasm-unsafe-eval'", "")));
  expect(fixed.join("; ")).toContain("script-src 'self'");
  return [...fixed, "connect-src 'self' ws: wss: http: https:"].join("; ");
}

/**
 * recordMicrophone, and every AudioWorkletNode made, every CSP violation,
 * and the track LiveKit last sends (the processor's output, once on).
 */
function recordEnhanced() {
  const Real = window.AudioWorkletNode;
  window.AudioWorkletNode = class extends Real {
    constructor(context, name, options) {
      super(context, name, options);
      (window.__worklets ||= []).push(name);
      this.addEventListener("processorerror", () =>
        (window.__workletErrors ||= []).push(name),
      );
    }
  };
  window.__cspViolations = [];
  document.addEventListener("securitypolicyviolation", (e) =>
    window.__cspViolations.push(`${e.violatedDirective} ${e.blockedURI}`),
  );
  const replace = RTCRtpSender.prototype.replaceTrack;
  RTCRtpSender.prototype.replaceTrack = function (track) {
    if (track?.kind === "audio") window.__sent = track;
    return replace.call(this, track);
  };
  const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    const stream = await real(constraints);
    if (constraints && constraints.audio) {
      (window.__micTracks ||= []).push(stream.getAudioTracks()[0]);
    }
    return stream;
  };
}

/** The browser's noise suppression on Alice's live microphone. */
const browserNoise = (page) =>
  page.evaluate(
    () =>
      window.__micTracks.findLast((t) => t.readyState === "live")?.getSettings()
        .noiseSuppression,
  );

test("enhanced noise suppression loads RNNoise under the production CSP, and stands in for the browser's (#304)", async ({
  browser,
}) => {
  const st = await openPerson(browser, "/", {
    name: "Storyteller",
    ...voiceOptions,
  });
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice"]);
  const alice = await joinByLink(browser, link, "Alice", {
    permissions: ["microphone"],
    initScript: recordEnhanced,
    csp: productionCsp(),
  });
  const requests = [];
  alice.on("request", (r) => requests.push(new URL(r.url()).pathname));
  await claimSeat(alice, "Alice");
  for (const page of [st, alice]) await inVoice(page);
  await expect.poll(() => playing(st)).toBe(1);
  // off by default: nothing of RNNoise downloaded
  expect(requests.filter((p) => /rnnoise|workletProcessor/.test(p))).toEqual(
    [],
  );
  expect(await browserNoise(alice)).toBe(true);

  const settings = await openSettings(alice, "chat");
  const enhanced = settings.locator('[data-test="voice-enhanced-noise"]');
  await expect(enhanced).toHaveAttribute("aria-pressed", "false");
  await enhanced.click();
  await expect(enhanced).toHaveAttribute("aria-pressed", "true");
  // the worklet runs: its module loaded from this origin (a node can only
  // be made once it registered), its WebAssembly fetched and compiled. A
  // node again if the browser's switch restarts the track: LiveKit
  // restarts the processor on the new one. (Playwright doesn't report a
  // worklet's own requests.)
  const worklets = () => alice.evaluate(() => window.__worklets || []);
  await expect.poll(async () => (await worklets()).length).toBeGreaterThan(0);
  expect(new Set(await worklets())).toEqual(
    new Set(["@sapphi-red/web-noise-suppressor/rnnoise"]),
  );
  expect(
    requests.some((p) => /\/assets\/rnnoise(_simd)?-.*\.wasm$/.test(p)),
  ).toBe(true);
  // and the browser's own is off, so the voice isn't suppressed twice
  await expect.poll(() => browserNoise(alice)).toBe(false);
  const noise = settings.locator('[data-test="voice-noise"]');
  await expect(noise).toBeDisabled();
  await expect(
    settings.locator('[data-test="voice-noise-replaced"]'),
  ).toBeVisible();
  await expect(
    settings.locator('[data-test="voice-enhanced-noise-failed"]'),
  ).toHaveCount(0);
  // what goes out is the chain's output, and it carries sound (a worklet
  // that failed to compile would send exact silence)
  const level = () =>
    alice.evaluate(async () => {
      const track = window.__sent;
      if (!track || track.readyState !== "live") return 0;
      const context = new AudioContext();
      const analyser = context.createAnalyser();
      context
        .createMediaStreamSource(new MediaStream([track]))
        .connect(analyser);
      const data = new Float32Array(analyser.fftSize);
      let peak = 0;
      for (let i = 0; i < 20; i++) {
        await new Promise((r) => setTimeout(r, 50));
        analyser.getFloatTimeDomainData(data);
        for (const v of data) peak = Math.max(peak, Math.abs(v));
      }
      await context.close();
      return peak;
    });
  await expect.poll(level, { timeout: 15000 }).toBeGreaterThan(0);

  // off again: the browser's comes back, and the processor goes
  await enhanced.click();
  await expect.poll(() => browserNoise(alice)).toBe(true);
  await expect(noise).toBeEnabled();
  await closeSettings(alice);

  // still in voice, still heard: nothing republished
  await expect(alice.locator('[data-test="voice-status"]')).toHaveText("Live");
  await expect.poll(() => playing(st)).toBe(1);
  expect(await alice.evaluate(() => window.__cspViolations)).toEqual([]);
  expect(await alice.evaluate(() => window.__workletErrors || [])).toEqual([]);
  for (const page of [st, alice]) expect(page.pageErrors).toEqual([]);
});

test("enhanced noise suppression that can't start (a CSP without 'wasm-unsafe-eval') leaves the browser's on (#304)", async ({
  browser,
}) => {
  const st = await openPerson(browser, "/", {
    name: "Storyteller",
    ...voiceOptions,
  });
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice"]);
  const alice = await joinByLink(browser, link, "Alice", {
    permissions: ["microphone"],
    initScript: recordEnhanced,
    csp: productionCsp({ wasm: false }),
  });
  await claimSeat(alice, "Alice");
  for (const page of [st, alice]) await inVoice(page);
  const settings = await openSettings(alice, "chat");
  await settings.locator('[data-test="voice-enhanced-noise"]').click();
  await expect(
    settings.locator('[data-test="voice-enhanced-noise-failed"]'),
  ).toBeVisible();
  // no worklet sending silence, and the browser's noise suppression stays
  expect(await alice.evaluate(() => window.__worklets || [])).toEqual([]);
  expect(await browserNoise(alice)).toBe(true);
  await expect(settings.locator('[data-test="voice-noise"]')).toBeEnabled();
  await closeSettings(alice);
  await expect(alice.locator('[data-test="voice-status"]')).toHaveText("Live");
  await expect.poll(() => playing(st)).toBe(1);
});

test("each person's volume is for the listener only, and kept (#306)", async ({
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
  for (const page of [st, alice, bob]) {
    await inVoice(page);
    await expect.poll(() => gains(page)).toEqual([1, 1]);
  }

  // Alice turns Bob up to 200% from his seat menu: only her playback changes
  const bobSeat = seat(alice, "Bob");
  await bobSeat.locator('[data-test="seat-name"]').click();
  const control = bobSeat.locator('[data-test="seat-volume"]');
  await expect(control).toBeVisible();
  await control.locator('[data-test="voice-volume-slider"]').fill("200");
  await expect(control.locator('[data-test="voice-volume-reset"]')).toHaveText(
    "200%",
  );
  await expect.poll(() => gains(alice)).toEqual([1, 2]);
  // the menu stays open while she adjusts
  await expect(bobSeat.locator('[data-test="seat-menu"]')).toBeVisible();

  // and mutes him for herself: she hears only the storyteller
  await control.locator('[data-test="voice-volume-mute"]').click();
  await expect.poll(() => gains(alice)).toEqual([1]);
  await expect(bobSeat.locator('[data-test="seat-muted-by-me"]')).toBeVisible();
  // Bob and the storyteller hear everyone as before, and see nothing of it
  await expect.poll(() => gains(bob)).toEqual([1, 1]);
  await expect.poll(() => gains(st)).toEqual([1, 1]);
  await expect(
    seat(st, "Bob").locator('[data-test="seat-muted-by-me"]'),
  ).toHaveCount(0);
  // and nothing of it went to the game server
  expect(JSON.stringify(alice.wsFrames)).not.toMatch(/volume/i);

  // unmuted: back to 200%. Deafen still silences everyone, and undeafening
  // brings each volume back
  await control.locator('[data-test="voice-volume-mute"]').click();
  await expect.poll(() => gains(alice)).toEqual([1, 2]);
  const deafen = alice.locator('[data-test="voice-deafen"]');
  await deafen.click();
  await expect.poll(() => gains(alice)).toEqual([]);
  await deafen.click();
  await expect.poll(() => gains(alice)).toEqual([1, 2]);

  // a place change: Alice takes Bob aside, and he keeps his volume
  if (!(await control.isVisible())) {
    await bobSeat.locator('[data-test="seat-name"]').click();
  }
  await control.locator('[data-test="voice-volume-slider"]').fill("50");
  await expect.poll(() => gains(alice)).toEqual([0.5, 1]);
  await startChat(alice, ["Bob"]);
  await answerChatInvite(bob);
  await expect.poll(() => gains(alice)).toEqual([0.5]);
  // back to the square (Bob, left alone, stays until he leaves too: #188)
  await (await openPlaces(alice)).locator('[data-test="chat-leave"]').click();
  await expect.poll(() => gains(alice)).toEqual([1]);
  await (await openPlaces(bob)).locator('[data-test="chat-leave"]').click();
  await expect.poll(() => gains(alice)).toEqual([0.5, 1]);

  // a reload: remembered, and applied once voice is back (at a click)
  await alice.reload();
  await expectConnected(alice, { storyteller: false });
  await expect(alice.locator('[data-test="voice-status"]')).toHaveCount(1);
  await alice.mouse.click(640, 700);
  await inVoice(alice);
  await expect.poll(() => gains(alice)).toEqual([0.5, 1]);
  await expect(
    seat(alice, "Bob").locator('[data-test="seat-muted-by-me"]'),
  ).toHaveCount(0);

  for (const page of [st, alice, bob]) expect(page.pageErrors).toEqual([]);
});

test("push to talk: the microphone sends only while held (#303)", async ({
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
  for (const page of [st, alice, bob]) await inVoice(page);
  // an open mic (the 440 Hz tone): Bob is speaking
  await expect(seat(alice, "Bob")).toHaveAttribute("data-speaking", "true", {
    timeout: 15_000,
  });

  // Bob turns on Push To Talk in Settings' Chat tab: muted while idle
  const settings = await openSettings(bob, "chat");
  const toggle = settings.locator('[data-test="push-to-talk"]');
  await expect(toggle).toHaveAttribute("aria-pressed", "false");
  await toggle.click();
  await expect(toggle).toHaveAttribute("aria-pressed", "true");
  await closeSettings(bob);
  const mic = bob.locator('[data-test="voice-mute"]');
  const status = bob.locator('[data-test="voice-status"]');
  await expect(mic).toHaveAttribute("data-ptt", "true");
  await expect(mic).toHaveAttribute("data-transmitting", "false");
  await expect(status).toHaveText("Push to talk");
  await expect(bob.locator('[data-test="voice-ptt"]')).toHaveText("hold .");
  await expect(seat(alice, "Bob")).toHaveAttribute("data-speaking", "false", {
    timeout: 15_000,
  });
  // to everyone else Bob just looks muted
  await expect(
    seat(alice, "Bob").locator('[data-test="seat-mic-off"]'),
  ).toHaveCount(1);
  // the same published track: no new microphone asked for
  expect(await bob.evaluate(() => window.__micRequests)).toBe(1);

  // [.] held: Bob talks, and Alice sees it
  await bob.keyboard.down(".");
  await expect(mic).toHaveAttribute("data-transmitting", "true");
  await expect(bob.locator('[data-test="voice-ptt"]')).toHaveText("Talking…");
  await expect(seat(alice, "Bob")).toHaveAttribute("data-speaking", "true", {
    timeout: 15_000,
  });
  await expect(
    seat(alice, "Bob").locator('[data-test="seat-mic-off"]'),
  ).toHaveCount(0);
  await bob.keyboard.up(".");
  await expect(mic).toHaveAttribute("data-transmitting", "false");
  await expect(seat(alice, "Bob")).toHaveAttribute("data-speaking", "false", {
    timeout: 15_000,
  });

  // the window losing focus mid-hold lets go at once
  await bob.keyboard.down(".");
  await expect(mic).toHaveAttribute("data-transmitting", "true");
  await bob.evaluate(() => window.dispatchEvent(new Event("blur")));
  await expect(mic).toHaveAttribute("data-transmitting", "false", {
    timeout: 1000,
  });
  await bob.keyboard.up(".");

  // the mic button is held with the mouse
  const box = await mic.boundingBox();
  await bob.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await bob.mouse.down();
  await expect(mic).toHaveAttribute("data-transmitting", "true");
  await expect(seat(alice, "Bob")).toHaveAttribute("data-speaking", "true", {
    timeout: 15_000,
  });
  await bob.mouse.up();
  await expect(mic).toHaveAttribute("data-transmitting", "false");
  expect(await bob.evaluate(() => window.__micRequests)).toBe(1);

  // deafen wins: held while deafened, nothing is sent
  await bob.locator('[data-test="voice-deafen"]').click();
  await bob.keyboard.down(".");
  await expect(mic).toHaveAttribute("data-transmitting", "false");
  await bob.keyboard.up(".");
  await bob.locator('[data-test="voice-deafen"]').click();

  // kept across a reload: back in voice (at a click) still push to talk,
  // and muted to the others
  await bob.reload();
  await expectConnected(bob, { storyteller: false });
  await bob.mouse.click(640, 700);
  await inVoice(bob);
  await expect(status).toHaveText("Push to talk");
  await expect(seat(alice, "Bob")).toHaveAttribute("data-speaking", "false", {
    timeout: 15_000,
  });

  // and turned off: back to the open mic it had
  const again = await openSettings(bob, "chat");
  await again.locator('[data-test="push-to-talk"]').click();
  await closeSettings(bob);
  await expect(status).toHaveText("Live");
  await expect(seat(alice, "Bob")).toHaveAttribute("data-speaking", "true", {
    timeout: 15_000,
  });

  for (const page of [st, alice, bob]) expect(page.pageErrors).toEqual([]);
});

/**
 * As fakeMicrophone (a 440 Hz tone), and what goes out is counted: every
 * peer connection, every track LiveKit adds to one (a publication), and
 * every track swapped in under a sender (a device switch or restart).
 */
function countPublishing() {
  window.__pcs = 0;
  window.__added = 0;
  window.__replacedTracks = 0;
  const Real = window.RTCPeerConnection;
  window.RTCPeerConnection = function (...args) {
    window.__pcs++;
    return new Real(...args);
  };
  window.RTCPeerConnection.prototype = Real.prototype;
  const addTransceiver = Real.prototype.addTransceiver;
  Real.prototype.addTransceiver = function (...args) {
    if (args[0] && typeof args[0] !== "string") window.__added++;
    return addTransceiver.apply(this, args);
  };
  const addTrack = Real.prototype.addTrack;
  Real.prototype.addTrack = function (...args) {
    window.__added++;
    return addTrack.apply(this, args);
  };
  const replace = RTCRtpSender.prototype.replaceTrack;
  RTCRtpSender.prototype.replaceTrack = function (track) {
    window.__replacedTracks++;
    return replace.call(this, track);
  };
  const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    if (!constraints || !constraints.audio) return real(constraints);
    const context = new AudioContext();
    const oscillator = context.createOscillator();
    oscillator.frequency.value = 440;
    const destination = context.createMediaStreamDestination();
    oscillator.connect(destination);
    oscillator.start();
    return destination.stream;
  };
}

const counted = (page) =>
  page.evaluate(() => ({
    pcs: window.__pcs,
    added: window.__added,
    replaced: window.__replacedTracks,
  }));

/** The setup's microphone level, 0..100. */
const micLevel = async (setup) =>
  Number(
    await setup
      .locator('[data-test="setup-mic-level"]')
      .getAttribute("aria-valuenow"),
  );

const SHOTS = process.env.E2E_SCREENSHOTS;

test("the private setup comes before voice the first time (#308)", async ({
  browser,
}) => {
  const st = await openPerson(browser, "/", {
    name: "Storyteller",
    ...voiceOptions,
  });
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice"]);
  const alice = await joinByLink(browser, link, "Alice", {
    permissions: ["microphone"],
    initScript: countPublishing,
    mediaSetupDone: false,
  });
  await inVoice(st);

  // joining the game would join voice: the setup comes first, before any
  // connection to LiveKit, and nothing is sent
  const setup = alice.locator('[data-test="media-setup"]');
  await expect(setup).toBeVisible();
  await expect(setup).toHaveAttribute("data-mode", "join");
  const status = alice.locator('[data-test="voice-status"]');
  await expect(status).toHaveAttribute("data-status", "off");
  await expect(status).toHaveText("Set up your microphone to join");
  // the microphone (already allowed) previews at once, privately
  await expect.poll(() => micLevel(setup)).toBeGreaterThan(10);
  expect(await counted(alice)).toMatchObject({ pcs: 0, added: 0 });
  if (SHOTS) await alice.screenshot({ path: `${SHOTS}/setup-join.png` });

  // "Join muted": in voice, and muted to everyone from the start
  await setup.locator('[data-test="setup-join-muted"]').click();
  await expect(setup).toBeHidden();
  await inVoice(alice);
  await expect(alice.locator('[data-test="voice-mute"]')).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await claimSeat(alice, "Alice");
  await expect(
    seat(st, "Alice").locator('[data-test="seat-mic-off"]'),
  ).toHaveCount(1);
  await expect(seat(st, "Alice")).not.toHaveAttribute("data-speaking", "true");

  // remembered: a reload goes straight back into voice
  await alice.reload();
  await expectConnected(alice, { storyteller: false });
  await alice.mouse.click(640, 700);
  await inVoice(alice);
  await expect(setup).toBeHidden();
  for (const page of [st, alice]) expect(page.pageErrors).toEqual([]);
});

test("the setup mid-game previews privately, and Apply switches the mic in place (#308)", async ({
  browser,
}) => {
  const st = await openPerson(browser, "/", {
    name: "Storyteller",
    ...voiceOptions,
  });
  const link = await hostSession(st, uniqueSessionId());
  await addPlayers(st, ["Alice"]);
  const alice = await joinByLink(browser, link, "Alice", {
    permissions: ["microphone"],
    initScript: countPublishing,
  });
  await claimSeat(alice, "Alice");
  for (const page of [st, alice]) await inVoice(page);
  await expect.poll(() => playing(st)).toBe(1);
  // Alice mutes: the others see her muted, not speaking
  const mute = alice.locator('[data-test="voice-mute"]');
  await mute.click();
  await expect(mute).toHaveAttribute("aria-pressed", "true");
  await expect(
    seat(st, "Alice").locator('[data-test="seat-mic-off"]'),
  ).toHaveCount(1);
  await expect(seat(st, "Alice")).toHaveAttribute("data-speaking", "false", {
    timeout: 15_000,
  });
  // mark the storyteller's <audio> for Alice: a republish would replace it
  await st.evaluate(() =>
    document.querySelectorAll("audio").forEach((a) => (a.dataset.before = "1")),
  );
  const before = await counted(alice);

  // the setup, from App Settings' Chat tab: the meter moves (a clone of her
  // muted microphone), while the others still get nothing
  const settings = await openSettings(alice, "chat");
  await settings.locator('[data-test="run-media-setup"]').click();
  const setup = alice.locator('[data-test="media-setup"]');
  await expect(setup).toHaveAttribute("data-mode", "settings");
  await expect(setup.locator('[data-test="media-setup-live"]')).toContainText(
    "your microphone is muted",
  );
  await expect.poll(() => micLevel(setup)).toBeGreaterThan(10);
  const loopback = setup.locator('[data-test="setup-loopback"]');
  await loopback.click();
  await expect(loopback).toHaveAttribute("aria-pressed", "true");
  // another microphone, previewed but not applied
  await setup
    .locator('[data-test="setup-mic-device"]')
    .selectOption({ label: "Fake Audio Input 1" });
  await expect.poll(() => micLevel(setup)).toBeGreaterThan(10);
  await alice.waitForTimeout(1000);
  expect(await counted(alice)).toEqual(before);
  await expect(seat(st, "Alice")).toHaveAttribute("data-speaking", "false");
  await expect(
    seat(st, "Alice").locator('[data-test="seat-mic-off"]'),
  ).toHaveCount(1);
  if (SHOTS) await alice.screenshot({ path: `${SHOTS}/setup-live.png` });

  // Apply: the live microphone moves to it under the same sender, still
  // muted; nothing published again
  await setup.locator('[data-test="setup-apply"]').click();
  await expect(setup.locator('[data-test="setup-apply"]')).toBeDisabled();
  await expect
    .poll(async () => (await counted(alice)).replaced)
    .toBeGreaterThan(before.replaced);
  const after = await counted(alice);
  expect(after.added).toBe(before.added);
  expect(after.pcs).toBe(before.pcs);
  await expect(mute).toHaveAttribute("aria-pressed", "true");
  await expect(
    seat(st, "Alice").locator('[data-test="seat-mic-off"]'),
  ).toHaveCount(1);
  await setup.locator('[data-test="setup-close"]').click();
  await expect(setup).toBeHidden();

  // and she's heard on that same track when she unmutes
  await closeSettings(alice);
  await mute.click();
  await expect(seat(st, "Alice")).toHaveAttribute("data-speaking", "true", {
    timeout: 15_000,
  });
  expect(
    await st.evaluate(
      () => document.querySelectorAll("audio:not([data-before])").length,
    ),
  ).toBe(0);
  expect((await counted(alice)).added).toBe(before.added);
  for (const page of [st, alice]) expect(page.pageErrors).toEqual([]);
});
