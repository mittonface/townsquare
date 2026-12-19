// The private microphone and camera setup (#308), as a storyteller: App
// Settings' Chat tab chooses the devices Chromium's fake media lists, the
// choice survives a reload, and "Run the Setup" previews the microphone (a
// moving level meter) and the camera locally. Needs no LiveKit (and runs
// with it too); the voice half (the setup before voice first starts, and a
// mid-game preview that publishes nothing) is in voice.spec.js.
const { test, expect } = require("@playwright/test");
const {
  closePeople,
  hostSession,
  openPerson,
  openSettings,
  uniqueSessionId,
} = require("./helpers");

test.afterEach(({ browser }) => closePeople(browser));

/**
 * The microphone is a 440 Hz tone (Chromium's fake audio capture doesn't
 * resolve in headless macOS); the camera is Chromium's fake one.
 */
function toneMicrophone() {
  const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  window.__tracks = [];
  navigator.mediaDevices.getUserMedia = async (constraints) => {
    let stream;
    if (!constraints || !constraints.audio) stream = await real(constraints);
    else {
      const context = new AudioContext();
      const oscillator = context.createOscillator();
      oscillator.frequency.value = 440;
      const destination = context.createMediaStreamDestination();
      oscillator.connect(destination);
      oscillator.start();
      stream = destination.stream;
    }
    window.__tracks.push(...stream.getTracks());
    return stream;
  };
}

const SHOTS = process.env.E2E_SCREENSHOTS;

test("the Chat tab chooses the devices, and the setup previews them privately", async ({
  browser,
}) => {
  const page = await openPerson(browser, "/", {
    name: "Storyteller",
    permissions: ["microphone", "camera"],
    initScript: toneMicrophone,
  });
  await hostSession(page, uniqueSessionId());
  // the browser lists device names once a capture was allowed
  await page.evaluate(async () => {
    const stream = await navigator.mediaDevices.getUserMedia({ video: true });
    stream.getTracks().forEach((t) => t.stop());
  });

  const settings = await openSettings(page, "chat");
  const mic = settings.locator('[data-test="settings-mic-device"]');
  const camera = settings.locator('[data-test="settings-camera-device"]');
  await expect(
    mic.locator("option", { hasText: "Fake Audio Input 1" }),
  ).toHaveCount(1);
  await expect(camera.locator("option")).not.toHaveCount(1);
  await expect(mic).toHaveValue("");
  await mic.selectOption({ label: "Fake Audio Input 1" });
  const chosen = await mic.inputValue();
  expect(chosen).not.toBe("");
  if (SHOTS) {
    await page.waitForTimeout(400); // the modal fades in
    await page.screenshot({ path: `${SHOTS}/chat-tab.png` });
  }

  const prefs = await page.evaluate(() =>
    JSON.parse(localStorage.getItem("townsquare.voicePrefs")),
  );
  expect(prefs.devices.audioinput).toEqual({
    id: chosen,
    label: "Fake Audio Input 1",
  });

  // saved in this browser. Chromium may give the device a new id after a
  // reload (as Safari does when site data is cleared): found by its name
  await page.reload();
  const again = await openSettings(page, "chat");
  const selected = (select) =>
    select.evaluate((s) => s.selectedOptions[0]?.textContent.trim());
  await expect
    .poll(() => selected(again.locator('[data-test="settings-mic-device"]')))
    .toBe("Fake Audio Input 1");
  const current = await again
    .locator('[data-test="settings-mic-device"]')
    .inputValue();

  // the setup: the microphone (allowed already) previews at once. (With
  // LiveKit on, the storyteller's voice has a microphone of its own, which
  // stays as it is.)
  const liveTracks = () =>
    page.evaluate(
      () => window.__tracks.filter((t) => t.readyState === "live").length,
    );
  const outside = await liveTracks();
  await again.locator('[data-test="run-media-setup"]').click();
  const setup = page.locator('[data-test="media-setup"]');
  await expect(setup).toBeVisible();
  await expect(setup).toHaveAttribute("data-mode", "settings");
  await expect(setup.locator('[data-test="setup-mic-device"]')).toHaveValue(
    current,
  );
  const meter = setup.locator('[data-test="setup-mic-level"]');
  await expect
    .poll(async () => Number(await meter.getAttribute("aria-valuenow")))
    .toBeGreaterThan(10);
  // the camera on request
  await setup.locator('[data-test="setup-camera-start"]').click();
  const video = setup.locator('[data-test="setup-camera-preview"]');
  await expect
    .poll(() => video.evaluate((v) => v.videoWidth))
    .toBeGreaterThan(0);
  // Chromium can choose the speakers
  await expect(
    setup.locator('[data-test="setup-speaker-device"] option'),
  ).not.toHaveCount(1);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/setup-settings.png` });

  // staged: Apply only when something changed, and nothing to apply yet
  await expect(setup.locator('[data-test="setup-apply"]')).toBeDisabled();
  await setup
    .locator('[data-test="setup-camera-device"]')
    .selectOption({ index: 1 });
  await expect(setup.locator('[data-test="setup-apply"]')).toBeEnabled();

  // Close: back to the Chat tab, the preview's tracks stopped, the camera
  // choice not saved
  await setup.locator('[data-test="setup-close"]').click();
  await expect(setup).toBeHidden();
  await expect(page.locator('[data-test="settings-panel-chat"]')).toBeVisible();
  expect(await liveTracks()).toBe(outside);
  const saved = await page.evaluate(
    () => JSON.parse(localStorage.getItem("townsquare.voicePrefs")).devices,
  );
  expect(saved.videoinput).toBeUndefined();
  expect(page.pageErrors).toEqual([]);
});
