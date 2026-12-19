import { beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";
import VoiceToggles from "@/components/VoiceToggles.vue";
import VoiceControls from "@/components/VoiceControls.vue";
import PushToTalkButton from "@/components/PushToTalkButton.vue";
import ChatTab from "@/components/settings/ChatTab.vue";
import { useKeymapStore } from "@/stores/keymap.ts";
import { useLayoutStore } from "@/stores/layout";
import { mountWithGame, seatedGame } from "../../helpers/game.ts";

// Push to talk in the UI (#303): the mic toggle becomes a hold-to-talk
// button with a transmitting indicator, a large floating one on phones and
// touch screens, the status line's hint, and the Chat tab's switch.

const voice = vi.hoisted(() => ({}));
vi.mock("@/game/voice/index.ts", async (original) => {
  const real = await original();
  const { computed } = await import("vue");
  return {
    ...real,
    useVoice: () => ({
      ...real.useVoice(),
      available: computed(() => voice.on.value),
      waiting: computed(() => false),
      state: voice.state,
      pushToTalk: voice.ptt,
      setMuted: (muted) => voice.calls.push(["muted", muted]),
      setDeafened: (d) => voice.calls.push(["deafened", d]),
      setPushToTalk: (on) => {
        voice.calls.push(["ptt", on]);
        voice.ptt.value = on;
      },
      setTalking: (held, options) =>
        voice.calls.push(
          options?.immediate ? ["talking", held, "now"] : ["talking", held],
        ),
    }),
  };
});

beforeEach(() => {
  localStorage.clear();
  voice.on = ref(true);
  voice.ptt = ref(true);
  voice.calls = [];
  voice.state = ref({
    status: "on",
    muted: true,
    talking: false,
    pushToTalk: true,
    deafened: false,
    cameraWanted: false,
    canPublish: true,
    canPublishVideo: true,
    error: null,
    micProcessing: null,
    micProcessingBusy: false,
  });
});

const mountIt = (component, options = {}) =>
  mountWithGame(component, {
    state: seatedGame(),
    me: "p1",
    mount: { attachTo: document.body },
    ...options,
  });

const pointer = (type, init = {}) =>
  new PointerEvent(type, {
    bubbles: true,
    cancelable: true,
    pointerId: 7,
    button: 0,
    ...init,
  });

const talking = (on) => {
  voice.state.value = { ...voice.state.value, talking: on, muted: !on };
};

describe("the mic toggle in push to talk (#303)", () => {
  it("holds to talk with the mouse or a finger, instead of toggling", async () => {
    const { wrapper } = mountIt(VoiceToggles);
    const mic = wrapper.find('[data-test="voice-mute"]');
    expect(mic.attributes("data-ptt")).toBe("true");
    expect(mic.attributes("title")).toBe("Hold . (or this button) to talk");
    mic.element.dispatchEvent(pointer("pointerdown"));
    await mic.trigger("click");
    expect(voice.calls).toEqual([["talking", true]]);
    mic.element.dispatchEvent(pointer("pointerup"));
    expect(voice.calls).toEqual([
      ["talking", true],
      ["talking", false],
    ]);
    // a cancelled touch (a scroll, the browser taking over) lets go too
    mic.element.dispatchEvent(pointer("pointerdown"));
    mic.element.dispatchEvent(pointer("pointercancel"));
    expect(voice.calls.slice(2)).toEqual([
      ["talking", true],
      ["talking", false],
    ]);
    // another button (right click) does nothing
    mic.element.dispatchEvent(pointer("pointerdown", { button: 2 }));
    expect(voice.calls).toHaveLength(4);
    wrapper.unmount();
  });

  it("holds with Space or Enter while focused, and lets go on blur", async () => {
    const { wrapper } = mountIt(VoiceToggles);
    const mic = wrapper.find('[data-test="voice-mute"]');
    await mic.trigger("keydown", { key: " " });
    await mic.trigger("keydown", { key: " ", repeat: true });
    await mic.trigger("keyup", { key: " " });
    await mic.trigger("keydown", { key: "Enter" });
    await mic.trigger("blur");
    expect(voice.calls).toEqual([
      ["talking", true],
      ["talking", false],
      ["talking", true],
      ["talking", false],
    ]);
    wrapper.unmount();
  });

  it("shows idle dimmed, and lit while transmitting", async () => {
    const { wrapper } = mountIt(VoiceToggles);
    const mic = () => wrapper.find('[data-test="voice-mute"]');
    expect(mic().classes()).toContain("ptt");
    expect(mic().classes()).not.toContain("transmitting");
    expect(mic().attributes("data-transmitting")).toBe("false");
    talking(true);
    await nextTick();
    expect(mic().classes()).toContain("transmitting");
    expect(mic().attributes("data-transmitting")).toBe("true");
    expect(mic().attributes("title")).toBe("Talking");
    wrapper.unmount();
  });

  it("names a rebound key", async () => {
    const { wrapper } = mountIt(VoiceToggles);
    useKeymapStore().rebind("mute", "m");
    await nextTick();
    expect(wrapper.find('[data-test="voice-mute"]').attributes("title")).toBe(
      "Hold M (or this button) to talk",
    );
    wrapper.unmount();
  });

  it("is a plain mute toggle with an open mic", async () => {
    voice.ptt.value = false;
    const { wrapper } = mountIt(VoiceToggles);
    const mic = wrapper.find('[data-test="voice-mute"]');
    expect(mic.attributes("data-ptt")).toBeUndefined();
    mic.element.dispatchEvent(pointer("pointerdown"));
    await mic.trigger("click");
    expect(voice.calls).toEqual([["muted", false]]);
    wrapper.unmount();
  });
});

describe("the floating hold-to-talk button (#303)", () => {
  it("shows on a narrow layout in push to talk, and holds to talk", async () => {
    const { wrapper } = mountIt(PushToTalkButton);
    const button = () => wrapper.find('[data-test="push-to-talk-button"]');
    expect(button().exists()).toBe(false);
    useLayoutStore().narrow = true;
    await nextTick();
    expect(button().exists()).toBe(true);
    expect(button().text()).toContain("Hold to talk");
    button().element.dispatchEvent(pointer("pointerdown"));
    talking(true);
    await nextTick();
    expect(button().classes()).toContain("transmitting");
    expect(button().attributes("data-transmitting")).toBe("true");
    expect(button().text()).toContain("Talking");
    // the long-press menu is cancelled, so it doesn't let go
    const menu = new Event("contextmenu", { bubbles: true, cancelable: true });
    button().element.dispatchEvent(menu);
    expect(menu.defaultPrevented).toBe(true);
    button().element.dispatchEvent(pointer("lostpointercapture"));
    expect(voice.calls).toEqual([
      ["talking", true],
      ["talking", false],
    ]);
    wrapper.unmount();
  });

  it("shows on a touch screen, whatever its width", async () => {
    vi.spyOn(window, "matchMedia").mockImplementation((query) => ({
      matches: query === "(pointer: coarse)",
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    const { wrapper } = mountIt(PushToTalkButton);
    useLayoutStore().narrow = false;
    await nextTick();
    expect(wrapper.find('[data-test="push-to-talk-button"]').exists()).toBe(
      true,
    );
    wrapper.unmount();
    vi.restoreAllMocks();
  });

  it("isn't there with an open mic, for spectators, or out of voice", async () => {
    const { wrapper } = mountIt(PushToTalkButton);
    useLayoutStore().narrow = true;
    const shown = async () => {
      await nextTick();
      return wrapper.find('[data-test="push-to-talk-button"]').exists();
    };
    expect(await shown()).toBe(true);
    voice.ptt.value = false;
    expect(await shown()).toBe(false);
    voice.ptt.value = true;
    voice.state.value = { ...voice.state.value, canPublish: false };
    expect(await shown()).toBe(false);
    voice.state.value = { ...voice.state.value, canPublish: true };
    voice.on.value = false;
    expect(await shown()).toBe(false);
    wrapper.unmount();
  });

  it("is disabled while deafened (deafen wins)", async () => {
    voice.state.value = { ...voice.state.value, deafened: true };
    const { wrapper } = mountIt(PushToTalkButton);
    useLayoutStore().narrow = true;
    await nextTick();
    const button = wrapper.find('[data-test="push-to-talk-button"]');
    expect(button.attributes("disabled")).toBeDefined();
    wrapper.unmount();
  });
});

describe("the voice status line in push to talk (#303)", () => {
  it("says how to talk, and that you are, outside the live region", async () => {
    const { wrapper } = mountIt(VoiceControls);
    const status = wrapper.find('[data-test="voice-status"]');
    const hint = () => wrapper.find('[data-test="voice-ptt"]');
    expect(status.text()).toBe("Push to talk");
    expect(hint().text()).toBe("hold .");
    expect(hint().attributes("role")).toBeUndefined();
    talking(true);
    await nextTick();
    expect(status.text()).toBe("Push to talk");
    expect(hint().text()).toBe("Talking…");
    expect(hint().attributes("data-talking")).toBe("true");
    wrapper.unmount();
  });

  it("is the usual Muted / Live with an open mic", async () => {
    voice.ptt.value = false;
    voice.state.value = { ...voice.state.value, pushToTalk: false };
    const { wrapper } = mountIt(VoiceControls);
    expect(wrapper.find('[data-test="voice-status"]').text()).toBe("Muted");
    expect(wrapper.find('[data-test="voice-ptt"]').exists()).toBe(false);
    wrapper.unmount();
  });
});

describe("the Chat tab's Push To Talk switch (#303)", () => {
  const labels = (wrapper) =>
    wrapper.findAll(".setting-row .label").map((l) => l.text());

  it("sits after the microphone's processing, and flips push to talk", async () => {
    voice.ptt.value = false;
    const { wrapper } = mountIt(ChatTab);
    expect(labels(wrapper).slice(4, 7)).toEqual([
      "Echo Cancellation",
      "Push To Talk",
      "Listen To Voice Chat",
    ]);
    const row = () => wrapper.find('[data-test="push-to-talk"]');
    expect(row().attributes("aria-pressed")).toBe("false");
    await row().trigger("click");
    expect(voice.calls).toEqual([["ptt", true]]);
    expect(row().attributes("aria-pressed")).toBe("true");
    expect(wrapper.find('[data-test="push-to-talk-hint"]').text()).toBe(
      "· hold . or the mic button to talk",
    );
    // the open-mic toggle waits until push to talk is off again
    expect(
      wrapper.find('[data-test="settings-microphone"]').attributes("disabled"),
    ).toBeDefined();
    await row().trigger("click");
    expect(voice.calls.at(-1)).toEqual(["ptt", false]);
    wrapper.unmount();
  });

  it("shows outside a game too (it's saved in this browser)", () => {
    voice.on.value = false;
    const { wrapper } = mountIt(ChatTab);
    expect(wrapper.find('[data-test="push-to-talk"]').exists()).toBe(true);
    wrapper.unmount();
  });
});
