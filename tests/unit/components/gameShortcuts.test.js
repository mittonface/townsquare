import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import App from "@/App.vue";
import { chatRequests, myChat } from "@/game";
import { useKeymapStore } from "@/stores/keymap.ts";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

// The keys #309 adds: [D] [.] [,] the voice toggles, [1]-[3] a player's
// chat requests, [Space] voting during a nomination, [/] the Shortcuts tab.

vi.mock("@/game/landing.ts", async (importOriginal) => ({
  ...(await importOriginal()),
  showsLanding: () => false,
}));

const voice = vi.hoisted(() => ({ on: null, state: null, calls: null }));
vi.mock("@/game/voice/index.ts", async (original) => {
  const real = await original();
  const { computed } = await import("vue");
  return {
    ...real,
    useVoice: () => ({
      ...real.useVoice(),
      available: computed(() => voice.on.value),
      state: voice.state,
      setMuted: (muted) => voice.calls.push(["muted", muted]),
      setDeafened: (deafened) => voice.calls.push(["deafened", deafened]),
      setCamera: (on) => voice.calls.push(["camera", on]),
      pushToTalk: voice.ptt,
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
  voice.ptt = ref(false);
  voice.state = ref({
    status: "on",
    muted: false,
    deafened: false,
    cameraWanted: false,
    canPublish: true,
    canPublishVideo: true,
    cameraOn: false,
    cameraError: null,
    speaking: [],
    error: null,
    videos: {},
    mutedMics: [],
  });
  voice.calls = [];
});

const mounted = [];
afterEach(() => {
  for (const wrapper of mounted.splice(0)) wrapper.unmount();
});

const mountApp = (options = {}) => {
  const app = mountWithGame(App, {
    mount: {
      attachTo: document.body,
      global: { stubs: { Vote: { template: "<div class='vote'/>" } } },
    },
    ...options,
  });
  mounted.push(app.wrapper);
  return app;
};

const flush = () => new Promise((r) => setTimeout(r));

const press = async (wrapper, key, init = {}) => {
  wrapper
    .find("#app")
    .element.dispatchEvent(
      new KeyboardEvent("keyup", { key, bubbles: true, ...init }),
    );
  await flush();
};

const run = (state, ...steps) =>
  steps.reduce((s, [who, command]) => must(s, as(who), command), state);

describe("the voice keys", () => {
  it("[D] deafens, [.] mutes the mic, [,] turns the camera on", async () => {
    const { wrapper } = mountApp({ state: seatedGame(), me: "p1" });
    await press(wrapper, "d");
    await press(wrapper, ".");
    await press(wrapper, ",");
    expect(voice.calls).toEqual([
      ["deafened", true],
      ["muted", true],
      ["camera", true],
    ]);
    voice.state.value = {
      ...voice.state.value,
      deafened: true,
      muted: true,
      cameraWanted: true,
    };
    voice.calls = [];
    await press(wrapper, "d");
    await press(wrapper, ".");
    await press(wrapper, ",");
    expect(voice.calls).toEqual([
      ["deafened", false],
      ["muted", false],
      ["camera", false],
    ]);
  });

  it("leaves a spectator only deafen, and do nothing without voice", async () => {
    voice.state.value = { ...voice.state.value, canPublish: false };
    const { wrapper } = mountApp({ state: seatedGame(), me: "spec" });
    await press(wrapper, ".");
    await press(wrapper, ",");
    await press(wrapper, "d");
    expect(voice.calls).toEqual([["deafened", true]]);

    voice.calls = [];
    voice.on.value = false;
    await press(wrapper, "d");
    expect(voice.calls).toEqual([]);
  });

  it("are ignored while typing, with a modifier, or rebound", async () => {
    const { wrapper } = mountApp({ state: seatedGame(), me: "p1" });
    const input = document.createElement("input");
    wrapper.find("#app").element.appendChild(input);
    input.dispatchEvent(
      new KeyboardEvent("keyup", { key: "d", bubbles: true }),
    );
    await press(wrapper, "d", { ctrlKey: true });
    expect(voice.calls).toEqual([]);

    useKeymapStore().rebind("deafen", "x");
    await press(wrapper, "d");
    expect(voice.calls).toEqual([]);
    await press(wrapper, "x");
    expect(voice.calls).toEqual([["deafened", true]]);
  });
});

describe("[.] in push to talk (#303)", () => {
  const key = (type, init, target = window) =>
    target.dispatchEvent(
      new KeyboardEvent(type, { bubbles: true, cancelable: true, ...init }),
    );
  /** Held and let go the way a person does: keydown, then keyup on #app. */
  const hold = async (wrapper, k, code) => {
    const app = wrapper.find("#app").element;
    key("keydown", { key: k, code }, app);
    await flush();
    key("keyup", { key: k, code }, app);
    await flush();
  };

  beforeEach(() => {
    voice.ptt.value = true;
  });

  it("is held to talk, and its keyup doesn't toggle mute", async () => {
    const { wrapper } = mountApp({ state: seatedGame(), me: "p1" });
    await hold(wrapper, ".", "Period");
    expect(voice.calls).toEqual([
      ["talking", true],
      ["talking", false],
    ]);
  });

  it("is held on its rebound key, set in the Shortcuts tab's store", async () => {
    const { wrapper } = mountApp({ state: seatedGame(), me: "p1" });
    useKeymapStore().rebind("mute", "m");
    await hold(wrapper, ".", "Period");
    expect(voice.calls).toEqual([]);
    await hold(wrapper, "m", "KeyM");
    expect(voice.calls).toEqual([
      ["talking", true],
      ["talking", false],
    ]);
  });

  it("isn't held while typing or in a modal, but is always let go", async () => {
    const { wrapper, ui } = mountApp({ state: seatedGame(), me: "p1" });
    const input = document.createElement("input");
    wrapper.find("#app").element.appendChild(input);
    key("keydown", { key: ".", code: "Period" }, input);
    ui.openSettings();
    key("keydown", { key: ".", code: "Period" });
    await flush();
    expect(voice.calls).toEqual([]);

    ui.toggleModal();
    await flush();
    key("keydown", { key: ".", code: "Period" });
    ui.openSettings();
    key("keyup", { key: ".", code: "Period" }, input);
    await flush();
    expect(voice.calls).toEqual([
      ["talking", true],
      ["talking", false],
    ]);
  });

  it("lets go at once when the window loses focus", async () => {
    mountApp({ state: seatedGame(), me: "p1" });
    key("keydown", { key: ".", code: "Period" });
    window.dispatchEvent(new Event("blur"));
    await flush();
    expect(voice.calls).toEqual([
      ["talking", true],
      ["talking", false, "now"],
    ]);
  });

  it("stops listening when the app unmounts", async () => {
    const { wrapper } = mountApp({ state: seatedGame(), me: "p1" });
    wrapper.unmount();
    mounted.length = 0;
    voice.calls = [];
    key("keydown", { key: ".", code: "Period" });
    expect(voice.calls).toEqual([]);
  });
});

describe("[1]-[3]: a player's chat requests", () => {
  const invited = () =>
    run(
      seatedGame(),
      ["p2", { type: "startConversation", with: ["p1"] }],
      ["p3", { type: "startConversation", with: ["p1"] }],
    );

  it("accept the request with that number, oldest first", async () => {
    const { wrapper, client } = mountApp({ state: invited(), me: "p1" });
    const [first, second] = chatRequests(client.view.value);
    expect([first.name, second.name]).toEqual(["Bob", "Cara"]);
    // nothing third to accept
    await press(wrapper, "3");
    expect(myChat(client.view.value)).toBeNull();
    await press(wrapper, "2");
    const v = client.view.value;
    expect(myChat(v)).not.toBeNull();
    expect(v.conversations.byId[myChat(v)].members).toContain("p3");
  });

  it("do nothing without a request; a storyteller's [1] stays Gather", async () => {
    const { wrapper, client } = mountApp({ state: seatedGame(), me: "p1" });
    await press(wrapper, "1");
    expect(myChat(client.view.value)).toBeNull();

    const st = mountApp({ state: seatedGame(), me: "st" });
    await press(st.wrapper, "1");
    expect(st.ui.modals.gather).toBe(true);
  });
});

describe("[Space]", () => {
  const nominated = () =>
    must(seatedGame(), as("st"), {
      type: "nominate",
      nominator: "s1",
      nominee: "s3",
    });

  it("votes during a nomination (and takes the vote back)", async () => {
    const { wrapper, client } = mountApp({ state: nominated(), me: "p2" });
    await press(wrapper, " ");
    expect(client.view.value.ballots.votes).toEqual({ s2: 1 });
    await press(wrapper, " ");
    expect(client.view.value.ballots.votes).toEqual({ s2: 0 });
  });

  it("marks the nominee for a storyteller during a nomination", async () => {
    const { wrapper, client } = mountApp({ state: nominated(), me: "st" });
    await press(wrapper, " ");
    expect(client.view.value.public.markedSeat).toBe("s3");
  });

  it("raises a hand with no nomination open", async () => {
    const { wrapper, client } = mountApp({ state: seatedGame(), me: "p2" });
    await press(wrapper, " ");
    expect(client.view.value.public.seatsById.s2.handRaised).toBe(true);
  });
});

describe("[/]", () => {
  it("opens App Settings on the Shortcuts tab", async () => {
    const { wrapper, ui } = mountApp({ state: seatedGame(), me: "p1" });
    await press(wrapper, "/");
    expect(ui.modals.settings).toBe(true);
    expect(ui.settingsTab).toBe("shortcuts");
  });
});
