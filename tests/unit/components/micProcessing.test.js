import { beforeEach, describe, expect, it, vi } from "vitest";
import { mount } from "@vue/test-utils";
import { computed, nextTick, ref } from "vue";
import { createPinia, setActivePinia } from "pinia";
import ChatTab from "@/components/settings/ChatTab.vue";
import { DEFAULT_MIC_PROCESSING } from "@/game/voice/audioSettings";

// The Chat tab's microphone rows (#304, #305, MicProcessingControls.vue):
// Audio Gain, Auto Gain Control, Noise Suppression and Echo Cancellation.

const voice = vi.hoisted(() => ({}));
vi.mock("@/game/voice/index.ts", async (original) => {
  const real = await original();
  return {
    ...real,
    useVoice: () => ({
      ...real.useVoice(),
      available: computed(() => voice.on.value),
      state: voice.state,
      micProcessing: voice.processing,
      setMicProcessing: async (p) => {
        voice.calls.push(p);
        voice.processing.value = p;
      },
    }),
  };
});

const support = vi.hoisted(() => ({ value: null }));
vi.mock("@/game/voice/audioSettings", async (original) => {
  const real = await original();
  return {
    ...real,
    supportedProcessing: () => support.value ?? real.supportedProcessing(),
  };
});

beforeEach(() => {
  setActivePinia(createPinia());
  support.value = null;
  voice.on = ref(true);
  voice.processing = ref({ ...DEFAULT_MIC_PROCESSING });
  voice.calls = [];
  voice.state = ref({
    status: "on",
    muted: false,
    deafened: false,
    cameraWanted: false,
    canPublish: true,
    canPublishVideo: true,
    micProcessing: {
      echoCancellation: true,
      noiseSuppression: true,
      autoGainControl: true,
    },
    micProcessingBusy: false,
  });
});

const mountTab = () =>
  mount(ChatTab, { global: { stubs: { "font-awesome-icon": true } } });

const row = (wrapper, id) => wrapper.find(`[data-test="${id}"]`);

describe("the Chat tab's microphone rows", () => {
  it("come in the order of the reference: gain, then the three switches, under Microphone", () => {
    const wrapper = mountTab();
    const labels = wrapper.findAll(".setting-row .label").map((l) => l.text());
    expect(labels.slice(0, 5)).toEqual([
      "Microphone",
      "Audio Gain",
      "Auto Gain Control",
      "Noise Suppression",
      "Echo Cancellation",
    ]);
  });

  it("show the saved settings, and flip them", async () => {
    voice.processing.value = {
      ...DEFAULT_MIC_PROCESSING,
      noiseSuppression: false,
    };
    const wrapper = mountTab();
    expect(row(wrapper, "voice-noise").attributes("aria-pressed")).toBe(
      "false",
    );
    expect(row(wrapper, "voice-echo").attributes("aria-pressed")).toBe("true");
    await row(wrapper, "voice-echo").trigger("click");
    await row(wrapper, "voice-agc").trigger("click");
    await row(wrapper, "voice-noise").trigger("click");
    expect(voice.calls.at(-1)).toEqual({
      ...DEFAULT_MIC_PROCESSING,
      echoCancellation: false,
      autoGainControl: false,
    });
    await nextTick();
    expect(row(wrapper, "voice-agc").attributes("aria-pressed")).toBe("false");
  });

  it("set the gain from 0 to 200 %", async () => {
    const wrapper = mountTab();
    const slider = row(wrapper, "voice-gain-slider");
    expect(slider.attributes()).toMatchObject({
      min: "0",
      max: "200",
      step: "10",
    });
    expect(row(wrapper, "voice-gain-value").text()).toBe("100%");
    await slider.setValue("170");
    expect(voice.calls.at(-1).inputGain).toBe(170);
    await nextTick();
    expect(row(wrapper, "voice-gain-value").text()).toBe("170%");
    await row(wrapper, "voice-gain-up").trigger("click");
    expect(voice.calls.at(-1).inputGain).toBe(180);
  });

  it("say when the browser kept a switch as it was", async () => {
    voice.processing.value = {
      ...DEFAULT_MIC_PROCESSING,
      echoCancellation: false,
    };
    const wrapper = mountTab();
    expect(row(wrapper, "voice-echo-kept").text()).toContain(
      "your browser kept this on",
    );
    expect(row(wrapper, "voice-noise-kept").exists()).toBe(false);
    // not while the change is still going in
    voice.state.value = { ...voice.state.value, micProcessingBusy: true };
    await nextTick();
    expect(row(wrapper, "voice-echo-kept").exists()).toBe(false);
  });

  it("say nothing about a switch the browser doesn't report", () => {
    voice.processing.value = {
      ...DEFAULT_MIC_PROCESSING,
      autoGainControl: false,
    };
    voice.state.value = {
      ...voice.state.value,
      micProcessing: { echoCancellation: true },
    };
    const wrapper = mountTab();
    expect(wrapper.find('[data-test$="-kept"]').exists()).toBe(false);
  });

  it("grey out a switch the browser can't change", () => {
    support.value = {
      echoCancellation: true,
      noiseSuppression: false,
      autoGainControl: false,
    };
    const wrapper = mountTab();
    expect(row(wrapper, "voice-agc").attributes("disabled")).toBeDefined();
    expect(row(wrapper, "voice-noise-unsupported").exists()).toBe(true);
    expect(row(wrapper, "voice-echo").attributes("disabled")).toBeUndefined();
  });

  it("show outside a game too, where the rest of the tab doesn't", () => {
    voice.on.value = false;
    voice.state.value = { ...voice.state.value, micProcessing: null };
    const wrapper = mountTab();
    expect(row(wrapper, "settings-microphone").exists()).toBe(false);
    expect(row(wrapper, "settings-listen").exists()).toBe(false);
    expect(row(wrapper, "voice-noise").exists()).toBe(true);
    expect(row(wrapper, "settings-chat-unavailable").exists()).toBe(true);
  });
});
