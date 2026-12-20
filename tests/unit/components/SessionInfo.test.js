import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextTick, ref } from "vue";
import Menu from "@/components/Menu.vue";
import { dialog } from "@/utils/dialog";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";
import { ALICE, fakeAccountApi, signIn } from "../../helpers/account.ts";
import { connectionStatus, sessionPeople } from "@/utils/sessionInfo.ts";

// The wifi icon opens the session-info panel (#312) instead of leaving.

const live = vi.hoisted(() => ({
  state: null,
  leave: null,
  shareUrl: null,
}));
vi.mock("@/game/session.ts", () => ({
  useSession: () => ({
    state: live.state,
    host: vi.fn(),
    join: vi.fn(),
    leave: live.leave,
    shareUrl: live.shareUrl,
  }),
}));

const hosting = (extra = {}) => ({
  mode: "remote",
  sessionId: "mygame",
  role: "storyteller",
  connected: true,
  reconnecting: false,
  ping: 42,
  clockOffset: 0,
  error: null,
  ...extra,
});

let wrapper;

beforeEach(() => {
  live.state = ref(hosting());
  live.leave = vi.fn().mockResolvedValue(undefined);
  live.shareUrl = vi.fn(() => "http://localhost/#mygame");
});

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
  vi.restoreAllMocks();
});

const mountMenu = (options = {}) => {
  fakeAccountApi({ signedIn: ALICE });
  const mounted = mountWithGame(Menu, {
    state: seatedGame(),
    mount: { attachTo: document.body },
    ...options,
  });
  signIn();
  wrapper = mounted.wrapper;
  return mounted;
};

const flush = () => new Promise((r) => setTimeout(r));
const indicator = () => wrapper.find('[data-test="session-indicator"]');
const panel = () => wrapper.find('[data-test="session-info"]');
const open = async () => {
  await indicator().trigger("click");
  await nextTick();
};

/** The listed people, as "name|kind|seat|connected". */
const people = () =>
  wrapper
    .findAll('[data-test="session-info-person"]')
    .map(
      (li) =>
        `${li.find(".name").text()}|${li.attributes("data-kind")}|${
          li.find('[data-test="session-info-seat"]').exists()
            ? li.find('[data-test="session-info-seat"]').text()
            : "-"
        }|${li.attributes("data-connected")}`,
    );

describe("SessionInfo: opening and closing", () => {
  it("opens from the wifi icon instead of leaving, and the icon closes it", async () => {
    mountMenu();
    expect(panel().exists()).toBe(false);
    expect(indicator().attributes("aria-expanded")).toBe("false");
    expect(indicator().attributes("aria-controls")).toBe("session-info");
    await open();
    expect(panel().exists()).toBe(true);
    expect(indicator().attributes("aria-expanded")).toBe("true");
    expect(live.leave).not.toHaveBeenCalled();
    await open();
    expect(panel().exists()).toBe(false);
  });

  it("moves focus into the panel, and Escape gives it back to the icon", async () => {
    mountMenu();
    await open();
    expect(document.activeElement?.dataset.test).toBe("session-info-copy-id");
    document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape" }));
    await nextTick();
    expect(panel().exists()).toBe(false);
    expect(document.activeElement).toBe(indicator().element);
  });

  it("closes on a press outside it, not inside", async () => {
    mountMenu();
    await open();
    panel()
      .element.querySelector("dl")
      .dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await nextTick();
    expect(panel().exists()).toBe(true);
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    await nextTick();
    expect(panel().exists()).toBe(false);
  });
});

describe("SessionInfo: what it shows", () => {
  it("shows the session id, the connection and the ping", async () => {
    mountMenu();
    await open();
    expect(wrapper.find('[data-test="session-info-id"]').text()).toBe("mygame");
    const connection = wrapper.find('[data-test="session-info-connection"]');
    expect(connection.attributes("data-status")).toBe("connected");
    expect(connection.text()).toBe("Connected (42ms)");
  });

  it("copies the session id and the player link", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
    mountMenu();
    await open();
    await wrapper.find('[data-test="session-info-copy-id"]').trigger("click");
    await flush();
    expect(writeText).toHaveBeenCalledWith("mygame");
    expect(
      wrapper
        .find('[data-test="session-info-copy-id"]')
        .attributes("aria-label"),
    ).toBe("Copied");
    await wrapper.find('[data-test="session-info-copy-link"]').trigger("click");
    await flush();
    expect(writeText).toHaveBeenCalledWith("http://localhost/#mygame");
    vi.unstubAllGlobals();
  });

  it("lists storytellers, players by seat, and spectators for a storyteller", async () => {
    // p2 drops: shown offline
    const state = must(
      seatedGame(),
      { kind: "system" },
      { type: "setConnected", member: "p2", connected: false },
    );
    mountMenu({ state });
    await open();
    const groups = wrapper.findAll(".group").map((g) => g.text());
    expect(groups).toEqual(["Storytellers 1", "Players 3", "Spectators 1"]);
    expect(people()).toEqual([
      "Storyteller|storyteller|-|true",
      "Alice|player|Seat 1|true",
      "Bob|player|Seat 2|false",
      "Cara|player|Seat 3|true",
      "Spectator|spectator|-|true",
    ]);
    expect(wrapper.find(".you").exists()).toBe(true);
  });

  it("never shows a player the spectators (they are invisible to players)", async () => {
    live.state = ref(hosting({ role: "player" }));
    mountMenu({ me: "p1" });
    await open();
    expect(
      wrapper.find('[data-test="session-info-group-spectator"]').exists(),
    ).toBe(false);
    expect(people()).toEqual([
      "Storyteller|storyteller|-|true",
      "Alice|player|Seat 1|true",
      "Bob|player|Seat 2|true",
      "Cara|player|Seat 3|true",
    ]);
    expect(panel().text()).not.toContain("Spectator");
    // the viewer is marked
    const me = wrapper
      .findAll('[data-test="session-info-person"]')
      .find((li) => li.find(".you").exists());
    expect(me.find(".name").text()).toBe("Alice");
  });
});

describe("SessionInfo: leaving", () => {
  it("leaves the session from the panel, after the confirmation", async () => {
    const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(false);
    mountMenu();
    await open();
    await wrapper.find('[data-test="session-info-leave"]').trigger("click");
    await flush();
    expect(confirm).toHaveBeenCalled();
    expect(live.leave).not.toHaveBeenCalled();
    expect(panel().exists()).toBe(false);
    confirm.mockResolvedValue(true);
    await open();
    await wrapper.find('[data-test="session-info-leave"]').trigger("click");
    await flush();
    expect(live.leave).toHaveBeenCalledWith();
  });
});

describe("sessionInfo helpers", () => {
  it("describes the connection", () => {
    const base = { sessionId: "x", connected: false, reconnecting: false };
    expect(connectionStatus({ ...base, sessionId: null, ping: null })).toEqual({
      status: "offline",
      text: "Not connected",
    });
    expect(
      connectionStatus({ ...base, connected: true, ping: null }).text,
    ).toBe("Connected");
    expect(
      connectionStatus({ ...base, reconnecting: true, ping: null }).status,
    ).toBe("reconnecting");
    expect(connectionStatus({ ...base, ping: null }).status).toBe("connecting");
  });

  it("puts unseated players after the seated ones", () => {
    let state = seatedGame();
    state = must(
      state,
      { kind: "system" },
      {
        type: "addMember",
        member: { id: "p4", kind: "player", name: "Zed" },
      },
    );
    // a minimal view: what sessionPeople reads
    const view = {
      me: state.members.st,
      members: Object.values(state.members),
      public: state.public,
    };
    const { players } = sessionPeople(view);
    expect(players.map((p) => [p.name, p.seat])).toEqual([
      ["Alice", 1],
      ["Bob", 2],
      ["Cara", 3],
      ["Zed", null],
    ]);
  });
});

describe("SessionInfo: the Wraith (#354)", () => {
  /** Alice (p1) the Wraith at night; Bob (p2) woken once her eyes are open. */
  const wraithNight = () => {
    const s = must(seatedGame(), as("st"), {
      type: "assignRole",
      seat: "s1",
      roleId: "wraith",
    });
    return must(s, as("st"), { type: "setPhase", time: "night" });
  };

  it("gives the Wraith its eyes, and nobody else", async () => {
    const { client } = mountMenu({ state: wraithNight(), me: "p1" });
    await open();
    const eyes = wrapper.find('[data-test="wraith-eyes"]');
    expect(eyes.attributes("data-mode")).toBe("closed");
    await wrapper.find('[data-test="wraith-eyes-peek"]').trigger("click");
    await flush();
    expect(client.view.value.wraithMode).toBe("peek");
    expect(
      wrapper.find('[data-test="wraith-eyes"]').attributes("data-mode"),
    ).toBe("peek");
    wrapper.unmount();
    mountMenu({ state: wraithNight(), me: "p2" });
    await open();
    expect(wrapper.find('[data-test="wraith-eyes"]').exists()).toBe(false);
  });

  it("logs the wakes the Wraith saw, with what was sent when its eyes were open", async () => {
    let s = must(wraithNight(), as("p1"), {
      type: "setWraithMode",
      mode: "open",
    });
    s = must(s, as("st"), {
      type: "sendWake",
      seats: ["s2"],
      message: [{ kind: "text", text: "You learn a 3" }],
    });
    mountMenu({ state: s, me: "p1" });
    await open();
    const entries = wrapper.findAll('[data-test="session-log-entry"]');
    expect(entries.map((e) => e.attributes("data-kind"))).toEqual(["woken"]);
    expect(entries[0].text()).toContain("Night 1: Bob was woken");
    expect(entries[0].text()).toContain("You learn a 3");
  });
});
