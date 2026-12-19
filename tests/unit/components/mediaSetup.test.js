import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";
import MediaSetupModal from "@/components/modals/MediaSetupModal.vue";
import ChatTab from "@/components/settings/ChatTab.vue";
import { mountWithGame, seatedGame } from "../../helpers/game.ts";

// The private microphone and camera setup (#308): the modal's two modes,
// staged device changes that apply only on Apply, the live notice, the
// speaker picker only where the browser can choose, the permission copy;
// and the Chat tab's device rows and its "Run the Setup" button.

const voice = vi.hoisted(() => ({}));
vi.mock("@/game/voice/index.ts", async (original) => {
  const real = await original();
  const { computed } = await import("vue");
  return {
    ...real,
    useVoice: () => ({
      ...real.useVoice(),
      available: computed(() => voice.on.value),
      state: voice.state,
      setupNeeded: computed(() => voice.needed.value),
      devices: voice.devices,
      setMuted: (muted) => voice.calls.push(["muted", muted]),
      setCamera: (on) => voice.calls.push(["camera", on]),
      setDevice: async (kind, device) => {
        voice.calls.push(["device", kind, device?.id ?? null]);
        if (voice.failDevice) return false;
        voice.devices.value = { ...voice.devices.value, [kind]: device };
        return true;
      },
      finishSetup: async (choice) => voice.calls.push(["finish", choice]),
      liveTrack: () => null,
      setCameraPaused: async (p) => voice.calls.push(["paused", p]),
    }),
  };
});

const speakers = vi.hoisted(() => ({ supported: false }));
vi.mock("@/game/voice/devices", async (original) => {
  const real = await original();
  return { ...real, supportsSpeakerChoice: () => speakers.supported };
});

const DEVICES = [
  { deviceId: "mic-1", kind: "audioinput", label: "Built-in Microphone" },
  { deviceId: "mic-2", kind: "audioinput", label: "USB Mic" },
  { deviceId: "cam-1", kind: "videoinput", label: "FaceTime HD" },
  { deviceId: "out-1", kind: "audiooutput", label: "Headphones" },
];

let media;
beforeEach(() => {
  localStorage.clear();
  speakers.supported = false;
  voice.on = ref(true);
  voice.needed = ref(false);
  voice.devices = ref({});
  voice.calls = [];
  voice.failDevice = false;
  voice.state = ref({
    status: "on",
    muted: true,
    deafened: false,
    pushToTalk: false,
    talking: false,
    cameraWanted: false,
    cameraOn: false,
    canPublish: true,
    canPublishVideo: true,
    error: null,
    micProcessing: null,
    micProcessingBusy: false,
  });
  media = {
    enumerateDevices: vi.fn(async () => DEVICES),
    getUserMedia: vi.fn(async () => {
      throw Object.assign(new Error("blocked"), { name: "NotAllowedError" });
    }),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  Object.defineProperty(navigator, "mediaDevices", {
    value: media,
    configurable: true,
  });
});
afterEach(() => {
  delete navigator.mediaDevices;
});

const flush = async () => {
  for (let i = 0; i < 5; i++) {
    await nextTick();
    await new Promise((r) => setTimeout(r));
  }
};

async function openSetup(mode = "settings") {
  const mounted = mountWithGame(MediaSetupModal, {
    state: seatedGame(),
    me: "p1",
    mount: { attachTo: document.body },
  });
  mounted.ui.openMediaSetup(mode);
  await flush();
  return mounted;
}

const find = (wrapper, id) => wrapper.find(`[data-test="${id}"]`);
const choose = async (wrapper, id, value) => {
  const select = find(wrapper, id);
  select.element.value = value;
  await select.trigger("change");
  await flush();
};

describe("the setup before voice first starts (join mode)", () => {
  it("offers Join with mic on, Join muted and Skip, and says it's private", async () => {
    const { wrapper } = await openSetup("join");
    expect(find(wrapper, "media-setup").attributes("data-mode")).toBe("join");
    expect(find(wrapper, "media-setup-private").text()).toContain(
      "Only you can see and hear this",
    );
    expect(find(wrapper, "setup-join-on").text()).toBe("Join with mic on");
    expect(find(wrapper, "setup-join-muted").text()).toBe("Join muted");
    expect(find(wrapper, "setup-skip").text()).toBe("Skip");
    expect(find(wrapper, "setup-apply").exists()).toBe(false);
  });

  it("lists the devices, and Join muted saves the one picked then joins", async () => {
    const { wrapper, ui } = await openSetup("join");
    const options = find(wrapper, "setup-mic-device")
      .findAll("option")
      .map((o) => o.text());
    expect(options).toEqual([
      "System default",
      "Built-in Microphone",
      "USB Mic",
    ]);
    await choose(wrapper, "setup-mic-device", "mic-2");
    // staged only: nothing applied yet
    expect(voice.calls).toEqual([]);
    await find(wrapper, "setup-join-muted").trigger("click");
    await flush();
    expect(voice.calls).toEqual([
      ["device", "audioinput", "mic-2"],
      ["finish", "muted"],
    ]);
    expect(ui.modals.mediaSetup).toBe(false);
  });

  it("Skip throws away what was picked; Escape (or ×) is a Skip", async () => {
    const skipped = await openSetup("join");
    await choose(skipped.wrapper, "setup-mic-device", "mic-2");
    await find(skipped.wrapper, "setup-skip").trigger("click");
    await flush();
    expect(voice.calls).toEqual([["finish", "skip"]]);

    voice.calls = [];
    const escaped = await openSetup("join");
    escaped.ui.toggleModal(); // Escape closes every modal (App.vue)
    await flush();
    expect(voice.calls).toEqual([["finish", "skip"]]);
  });
});

describe("the setup any other time (settings mode)", () => {
  it("applies a device only when Apply is pressed", async () => {
    voice.devices.value = {
      audioinput: { id: "mic-1", label: "Built-in Microphone" },
    };
    const { wrapper } = await openSetup();
    const apply = find(wrapper, "setup-apply");
    expect(find(wrapper, "setup-mic-device").element.value).toBe("mic-1");
    expect(apply.attributes("disabled")).toBeDefined();
    await choose(wrapper, "setup-mic-device", "mic-2");
    expect(voice.calls).toEqual([]);
    expect(apply.attributes("disabled")).toBeUndefined();
    await apply.trigger("click");
    await flush();
    expect(voice.calls).toEqual([["device", "audioinput", "mic-2"]]);
    expect(apply.attributes("disabled")).toBeDefined();
  });

  it("Close discards what was picked and goes back to App Settings' Chat tab", async () => {
    const { wrapper, ui } = await openSetup();
    await choose(wrapper, "setup-camera-device", "cam-1");
    await find(wrapper, "setup-close").trigger("click");
    await flush();
    expect(voice.calls).toEqual([]);
    expect(ui.modals.mediaSetup).toBe(false);
    expect(ui.modals.settings).toBe(true);
    expect(ui.settingsTab).toBe("chat");
  });

  it("says when a device couldn't be switched", async () => {
    voice.failDevice = true;
    const { wrapper } = await openSetup();
    await choose(wrapper, "setup-mic-device", "mic-2");
    await find(wrapper, "setup-apply").trigger("click");
    await flush();
    expect(find(wrapper, "setup-apply-error").text()).toContain(
      "the ones before are still in use",
    );
  });

  it("in voice, says what others still get from you", async () => {
    const muted = await openSetup();
    expect(find(muted.wrapper, "media-setup-live").text()).toContain(
      "your microphone is muted",
    );
    voice.state.value = { ...voice.state.value, muted: false, cameraOn: true };
    await nextTick();
    expect(find(muted.wrapper, "media-setup-live").text()).toContain(
      "people with you can still hear your microphone, and see your camera",
    );
    voice.state.value = { ...voice.state.value, pushToTalk: true };
    await nextTick();
    expect(find(muted.wrapper, "media-setup-live").text()).toContain(
      "only while you hold push to talk",
    );
    voice.state.value = { ...voice.state.value, status: "off" };
    await nextTick();
    expect(find(muted.wrapper, "media-setup-live").exists()).toBe(false);
  });

  it("hides the speaker picker where the browser can't choose", async () => {
    const without = await openSetup();
    expect(find(without.wrapper, "setup-speaker-device").exists()).toBe(false);
    expect(find(without.wrapper, "setup-speaker-system").text()).toContain(
      "system output",
    );
    expect(find(without.wrapper, "setup-test-sound").exists()).toBe(true);
    speakers.supported = true;
    const withIt = await openSetup();
    expect(
      find(withIt.wrapper, "setup-speaker-device")
        .findAll("option")
        .map((o) => o.text()),
    ).toEqual(["System default", "Headphones"]);
  });

  it("asks before using the microphone, and says when the browser blocks it", async () => {
    const { wrapper } = await openSetup();
    // nothing captured by itself: the permission isn't known to be granted
    expect(media.getUserMedia).not.toHaveBeenCalled();
    const start = find(wrapper, "setup-mic-start");
    expect(start.text()).toBe("Allow Microphone");
    await start.trigger("click");
    await flush();
    expect(media.getUserMedia).toHaveBeenCalledTimes(1);
    expect(find(wrapper, "setup-mic-error").text()).toContain(
      "Your browser blocked the microphone",
    );
  });

  it("previews locally: the microphone test never publishes or switches anything", async () => {
    const track = {
      kind: "audio",
      enabled: true,
      readyState: "live",
      stop: vi.fn(),
    };
    media.getUserMedia = vi.fn(async () => ({
      getAudioTracks: () => [track],
      getVideoTracks: () => [],
    }));
    const { wrapper, ui } = await openSetup();
    await find(wrapper, "setup-mic-start").trigger("click");
    await flush();
    expect(find(wrapper, "setup-mic-level").exists()).toBe(true);
    expect(voice.calls).toEqual([]);
    ui.toggleModal();
    await flush();
    // closed: the preview's capture is stopped
    expect(track.stop).toHaveBeenCalled();
    expect(voice.calls).toEqual([]);
  });
});

describe("the Chat tab's device rows (#308)", () => {
  const mountTab = () =>
    mountWithGame(ChatTab, {
      state: seatedGame(),
      me: "p1",
      mount: { attachTo: document.body },
    });

  it("choose the microphone and camera at once, beside their switches", async () => {
    voice.devices.value = { videoinput: { id: "cam-1", label: "FaceTime HD" } };
    const { wrapper } = mountTab();
    await flush();
    expect(find(wrapper, "settings-camera-device").element.value).toBe("cam-1");
    expect(find(wrapper, "settings-microphone").exists()).toBe(true);
    expect(find(wrapper, "settings-camera").exists()).toBe(true);
    await choose(wrapper, "settings-mic-device", "mic-2");
    await choose(wrapper, "settings-camera-device", "");
    expect(voice.calls).toEqual([
      ["device", "audioinput", "mic-2"],
      ["device", "videoinput", null],
    ]);
  });

  it("show outside a game too, without the switches", async () => {
    voice.on.value = false;
    const { wrapper } = mountTab();
    await flush();
    expect(find(wrapper, "settings-mic-device").exists()).toBe(true);
    expect(find(wrapper, "settings-microphone").exists()).toBe(false);
    expect(find(wrapper, "settings-camera").exists()).toBe(false);
  });

  it("keep a saved device that isn't plugged in, marked so", async () => {
    voice.devices.value = { audioinput: { id: "yeti", label: "Yeti" } };
    const { wrapper } = mountTab();
    await flush();
    // voice uses the system default meanwhile (index.ts)
    const select = find(wrapper, "settings-mic-device");
    expect(select.element.value).toBe("yeti");
    expect(select.find("option:checked").text()).toBe("Yeti (not connected)");
  });

  it("Run the Setup opens the setup", async () => {
    const { wrapper, ui } = mountTab();
    await flush();
    await find(wrapper, "run-media-setup").trigger("click");
    expect(ui.modals.mediaSetup).toBe(true);
    expect(ui.mediaSetupMode).toBe("settings");
  });
});
