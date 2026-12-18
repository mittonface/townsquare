import { describe, it, expect, vi } from "vitest";
import EditionModal from "@/components/modals/EditionModal.vue";
import NpcModal from "@/components/modals/NpcModal.vue";
import RolesModal from "@/components/modals/RolesModal.vue";
import ReferenceModal from "@/components/modals/ReferenceModal.vue";
import { dialog, state as dialogs, settle } from "@/utils/dialog";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

const flush = () => new Promise((r) => setTimeout(r));
const URL = "https://example.com/custom-script.json";

const response = (status, body) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });

const open = async (ui, name) => {
  ui.toggleModal(name);
  await flush();
};

/** A game with `count` seats, all empty, and the storyteller "st". */
const gameWithSeats = (count) =>
  must(seatedGame(), as("st"), { type: "setSeatCount", count });

describe("EditionModal", () => {
  const mountModal = (options = {}) => {
    const mounted = mountWithGame(EditionModal, options);
    const alert = vi.spyOn(dialog, "alert").mockResolvedValue();
    return { ...mounted, alert };
  };

  it("sets an official edition and drops the Fabled in play", async () => {
    let state = must(seatedGame(), as("st"), {
      type: "addNpc",
      roleId: "bootlegger",
    });
    state = must(state, as("st"), { type: "setEdition", editionId: "tb" });
    const { wrapper, client, ui } = mountModal({ state });
    await open(ui, "edition");
    await wrapper.find("li.edition-bmr").trigger("click");
    await flush();
    expect(client.view.value.public.script.edition.id).toBe("bmr");
    expect(client.view.value.public.npcs).toEqual([]);
    // ported from tests/unit/store/edition.test.js
    expect(ui.modals.edition).toBe(false);
  });

  it("loads a custom script from a list of ids, with its _meta", async () => {
    const { wrapper, client } = mountModal({ state: seatedGame() });
    wrapper.vm.isCustom = true;
    await wrapper.vm.loadCustom([
      { id: "_meta", name: "Mine", author: "Me", firstNight: ["Dusk"] },
      "washerwoman",
      { id: "Fancy Role", name: "Fancy", team: "traveler", ability: "Hi." },
    ]);
    const { script } = client.view.value.public;
    expect(script.edition.id).toBe("custom");
    expect(script.edition.name).toBe("Mine");
    expect(script.edition.firstNight).toEqual(["dusk"]);
    expect(script.roles).toContain("washerwoman");
    expect(script.customRoles.map((r) => r.id)).toEqual(["fancyrole"]);
    expect(wrapper.vm.isCustom).toBe(false);
  });

  it("loads a custom script from a URL", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => response(200, ["washerwoman", "chef"])),
    );
    const { wrapper, client, alert } = mountModal({ state: seatedGame() });
    await wrapper.vm.handleURL(URL);
    expect(fetch).toHaveBeenCalledWith(URL);
    expect(client.view.value.public.script.roles).toEqual([
      "washerwoman",
      "chef",
    ]);
    expect(alert).not.toHaveBeenCalled();
  });

  it("loads a custom script from the clipboard", async () => {
    vi.stubGlobal("navigator", {
      clipboard: { readText: async () => '["empath"]' },
    });
    const { wrapper, client } = mountModal({ state: seatedGame() });
    await wrapper.vm.readFromClipboard();
    expect(client.view.value.public.script.roles).toEqual(["empath"]);
    vi.unstubAllGlobals();
  });

  it("reports unreadable clipboard JSON", async () => {
    vi.stubGlobal("navigator", {
      clipboard: { readText: async () => "{nope" },
    });
    const { wrapper, alert } = mountModal({ state: seatedGame() });
    await wrapper.vm.readFromClipboard();
    expect(alert.mock.calls[0][0]).toMatch(/Error reading custom script/);
    vi.unstubAllGlobals();
  });

  it("toasts the engine's error for a script with no valid characters", async () => {
    const { wrapper, client } = mountModal({ state: seatedGame() });
    const before = client.view.value.public.script;
    await wrapper.vm.loadCustom([{ id: "broken" }, 42, null]);
    expect(dialogs.toasts.map((t) => t.message ?? t.text ?? t)).toEqual(
      expect.arrayContaining([expect.stringMatching(/no valid characters/)]),
    );
    expect(client.view.value.public.script).toEqual(before);
  });

  it("alerts when the file isn't a list", async () => {
    const { wrapper, alert } = mountModal({ state: seatedGame() });
    await wrapper.vm.loadCustom({ id: "washerwoman" });
    expect(alert).toHaveBeenCalledTimes(1);
  });

  describe("load custom script from URL (#15)", () => {
    it("shows an error when the request fails", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => {
          throw new TypeError("Failed to fetch");
        }),
      );
      const { wrapper, client, alert } = mountModal({ state: seatedGame() });
      await expect(wrapper.vm.handleURL(URL)).resolves.toBeUndefined();
      expect(client.view.value.public.script.edition.id).not.toBe("custom");
      expect(alert).toHaveBeenCalledTimes(1);
      expect(alert.mock.calls[0][0]).toMatch(/Error loading custom script/);
      expect(alert.mock.calls[0][0]).toMatch(/Failed to fetch/);
    });

    it("shows an error for a non-2xx response, even with a JSON body", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => response(404, { error: "not found" })),
      );
      const { wrapper, client, alert } = mountModal({ state: seatedGame() });
      await wrapper.vm.handleURL(URL);
      expect(client.view.value.public.script.edition.id).not.toBe("custom");
      expect(alert.mock.calls[0][0]).toMatch(/404/);
    });

    it("shows an error when the response is not JSON", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async () => response(200, "<html>nope</html>")),
      );
      const { wrapper, alert } = mountModal({ state: seatedGame() });
      await wrapper.vm.handleURL(URL);
      expect(alert.mock.calls[0][0]).toMatch(/Error loading custom script/);
    });
  });
});

describe("NpcModal", () => {
  it("lists Fabled, then Loric, and adds the one clicked", async () => {
    const { wrapper, client, ui } = mountWithGame(NpcModal, {
      state: seatedGame(),
    });
    await open(ui, "npc");
    const names = () => wrapper.findAll("ul.tokens li").map((l) => l.text());
    expect(names().join(" ")).toMatch(/Doomsayer/);
    expect(names().join(" ")).not.toMatch(/Bootlegger/);

    const buttons = wrapper.findAll(".button-group .button");
    await buttons[1].trigger("click");
    expect(names().join(" ")).toMatch(/Bootlegger/);

    await wrapper.findAll("ul.tokens li")[0].trigger("click");
    await flush();
    expect(client.view.value.public.npcs).toHaveLength(1);
    expect(ui.modals.npc).toBe(false);
  });

  it("doesn't offer a character that's already in play", async () => {
    const state = must(seatedGame(), as("st"), {
      type: "addNpc",
      roleId: "bootlegger",
    });
    const { wrapper, ui } = mountWithGame(NpcModal, { state });
    await open(ui, "npc");
    await wrapper.findAll(".button-group .button")[1].trigger("click");
    expect(wrapper.find("ul.tokens").text()).not.toMatch(/Bootlegger/);
  });
});

describe("RolesModal", () => {
  const tbGame = (seats = 7) =>
    must(gameWithSeats(seats), as("st"), {
      type: "setEdition",
      editionId: "tb",
    });

  const mountRoles = async (options = {}) => {
    const mounted = mountWithGame(RolesModal, {
      state: tbGame(),
      ...options,
    });
    await open(mounted.ui, "roles");
    return mounted;
  };

  it("selects the setup table's composition at random", async () => {
    const { wrapper } = await mountRoles();
    // 7 players: 5 townsfolk, 0 outsiders, 1 minion, 1 demon
    expect(wrapper.findAll("ul.tokens li.selected")).toHaveLength(7);
    expect(wrapper.text()).toContain("Pass out 7 characters randomly");
  });

  it("assigns one character per seat, shuffled in the browser", async () => {
    const { wrapper, client, ui } = await mountRoles();
    vi.spyOn(Math, "random").mockReturnValue(0);
    await wrapper.find(".button.assign-send").trigger("click");
    await flush();
    expect(dialogs.queue[0]).toBeDefined();
    settle(true);
    await flush();
    Math.random.mockRestore();

    const { seats } = client.view.value.public;
    const assigned = seats.map(
      (s) => client.view.value.grimoire.roles[s]?.roleId,
    );
    expect(assigned.every(Boolean)).toBe(true);
    expect(new Set(assigned).size).toBe(7);
    expect(ui.modals.roles).toBe(false);
  });

  it("sends characters only to seated players", async () => {
    const { wrapper, client } = await mountRoles();
    await wrapper.find(".button.assign-send").trigger("click");
    await flush();
    settle(true);
    await flush();
    const told = client.state.told;
    // the fixture seats three players: they were told their characters
    expect(Object.keys(told).sort()).toEqual(["p1", "p2", "p3"]);
    expect(told.p1.roleId).toBe(client.view.value.grimoire.roles.s1.roleId);
  });

  it("highlights the seats for two seconds after sending", async () => {
    const { wrapper, ui } = await mountRoles();
    await wrapper.find(".button.assign-send").trigger("click");
    await flush();
    settle(true);
    await flush();
    expect(ui.isRolesDistributed).toBe(true);
    await vi.waitFor(() => expect(ui.isRolesDistributed).toBe(false), {
      timeout: 3000,
    });
  });

  it("doesn't assign when the confirmation is declined", async () => {
    const { wrapper, client } = await mountRoles();
    await wrapper.find(".button.assign-send").trigger("click");
    await flush();
    settle(false);
    await flush();
    expect(client.view.value.grimoire.roles).toEqual({});
  });

  it("is deterministic with a mocked Math.random", async () => {
    const run = async () => {
      vi.spyOn(Math, "random").mockReturnValue(0.3);
      const { wrapper, client } = await mountRoles();
      await wrapper.find(".button.assign-send").trigger("click");
      await flush();
      settle(true);
      await flush();
      const roles = client.view.value.grimoire.roles;
      Math.random.mockRestore();
      return Object.values(roles).map((r) => r.roleId);
    };
    const first = await run();
    expect(first).toHaveLength(7);
    expect(await run()).toEqual(first);
  });

  it("offers only 'assign randomly' while the Gardener or Tor is in play", async () => {
    const state = must(tbGame(), as("st"), {
      type: "addNpc",
      roleId: "gardener",
    });
    const { wrapper, client } = await mountRoles({ state });
    expect(wrapper.find(".button.assign-send").exists()).toBe(false);
    expect(wrapper.find(".button.assign").text()).toMatch(
      /Assign 7 characters randomly/,
    );
    await wrapper.find(".button.assign").trigger("click");
    await flush();
    expect(Object.keys(client.view.value.grimoire.roles)).toHaveLength(7);
    expect(client.state.told).toEqual({});
  });

  it("offers a mock assignment when allowed", async () => {
    const { wrapper } = await mountRoles({
      ui: { isMockAssignmentsAllowed: true },
    });
    expect(wrapper.find(".button.assign").text()).toMatch(/Mock assignment/);
  });

  it("doesn't assign a selection of the wrong size, and skips Travellers", async () => {
    const state = must(tbGame(), as("st"), {
      type: "assignRole",
      seat: "s7",
      roleId: "scapegoat",
    });
    const { wrapper, client, ui } = await mountRoles({
      state,
      ui: { isMockAssignmentsAllowed: true },
    });
    // 6 non-travellers now; the selection follows
    expect(wrapper.text()).toContain("for 6 players");
    await wrapper.findAll("ul.tokens li.selected .token")[0].trigger("click");
    expect(wrapper.find(".button.assign").classes()).toContain("disabled");
    await wrapper.find(".button.assign").trigger("click");
    await flush();
    expect(Object.keys(client.view.value.grimoire.roles)).toEqual(["s7"]);

    // pick six legal characters (the random pick may include the Drunk)
    wrapper.vm.selection = Object.fromEntries(
      ["chef", "empath", "monk", "poisoner", "imp", "slayer"].map((id) => [
        id,
        1,
      ]),
    );
    await wrapper.vm.$nextTick();
    await wrapper.find(".button.assign").trigger("click");
    await flush();
    const roles = client.view.value.grimoire.roles;
    expect(roles.s7.roleId).toBe("scapegoat");
    expect(Object.keys(roles)).toHaveLength(7);
    expect(ui.modals.roles).toBe(false);
  });
});

describe("ReferenceModal", () => {
  const jinxScript = (state) =>
    must(state, as("st"), {
      type: "loadScript",
      roles: [
        "alchemist",
        "boffin",
        "washerwoman",
        {
          id: "mine",
          name: "Mine",
          team: "townsfolk",
          ability: "Custom.",
          jinxes: [{ id: "washerwoman", reason: "Custom jinx reason." }],
        },
      ],
      meta: { name: "Jinxy", bootlegger: ["No hats."] },
    });

  it("lists the characters, official and custom jinxes, and the rules", async () => {
    const { wrapper, ui } = mountWithGame(ReferenceModal, {
      state: jinxScript(seatedGame()),
    });
    await open(ui, "reference");
    const text = wrapper.text();
    expect(text).toContain("Jinxy");
    expect(text).toContain("Washerwoman");
    expect(text).toContain("No hats.");
    const jinxed = wrapper.find(".jinxed");
    expect(jinxed.text()).toContain("Alchemist & Boffin");
    expect(jinxed.text()).toContain("Mine & Washerwoman");
    expect(jinxed.text()).toContain("Custom jinx reason.");
  });

  it("doesn't list a jinx whose other character is off the script", async () => {
    const state = must(seatedGame(), as("st"), {
      type: "loadScript",
      roles: ["alchemist", "washerwoman"],
      meta: {},
    });
    const { wrapper, ui } = mountWithGame(ReferenceModal, { state });
    await open(ui, "reference");
    expect(wrapper.find(".jinxed").exists()).toBe(false);
  });

  const withRoles = () => {
    let state = must(seatedGame(), as("st"), {
      type: "setEdition",
      editionId: "tb",
    });
    state = must(state, as("st"), {
      type: "assignRole",
      seat: "s1",
      roleId: "washerwoman",
    });
    return must(state, as("st"), {
      type: "assignRole",
      seat: "s2",
      roleId: "washerwoman",
    });
  };

  it("shows who has what to the storyteller", async () => {
    const { wrapper, ui } = mountWithGame(ReferenceModal, {
      state: withRoles(),
    });
    await open(ui, "reference");
    expect(wrapper.find(".player").text()).toBe("Alice, Bob");
  });

  it("shows players only what is public", async () => {
    const { wrapper, ui } = mountWithGame(ReferenceModal, {
      state: withRoles(),
      me: "spec",
    });
    await open(ui, "reference");
    expect(wrapper.text()).toContain("Washerwoman");
    expect(wrapper.find(".player").exists()).toBe(false);
  });
});

// Keyboard access (#247): real buttons, or `v-press` (Enter, Space) on the
// rest, in the Edition and Roles modals.
describe("keyboard access in the Edition modal (#247)", () => {
  const mountModal = () => {
    const mounted = mountWithGame(EditionModal, { state: seatedGame() });
    vi.spyOn(dialog, "alert").mockResolvedValue();
    return mounted;
  };

  it("picks an edition with Enter", async () => {
    const { wrapper, client, ui } = mountModal();
    await open(ui, "edition");
    const option = wrapper.find('[data-test="edition-option"].edition-bmr');
    expect(option.attributes("role")).toBe("button");
    expect(option.attributes("tabindex")).toBe("0");
    await option.trigger("keydown", { key: "Enter" });
    await flush();
    expect(client.view.value.public.script.edition.id).toBe("bmr");
    expect(ui.modals.edition).toBe(false);
  });

  it("has real buttons on the custom page, and a pressable list", async () => {
    const { wrapper, ui } = mountModal();
    await open(ui, "edition");
    const custom = wrapper.find('[data-test="edition-custom"]');
    await custom.trigger("keyup", { key: " " });
    expect(wrapper.find("h3").text()).toContain("custom script");
    for (const name of ["upload", "url", "clipboard", "back"]) {
      const button = wrapper.find(`[data-test="custom-${name}"]`);
      expect(button.element.tagName).toBe("BUTTON");
      expect(button.attributes("type")).toBe("button");
    }
    expect(
      wrapper.find('[data-test="custom-script"]').attributes("tabindex"),
    ).toBe("0");
    await wrapper.find('[data-test="custom-back"]').trigger("click");
    expect(wrapper.find('[data-test="edition-option"]').exists()).toBe(true);
  });
});

describe("keyboard access in the Roles modal (#247)", () => {
  const mountRoles = async () => {
    const mounted = mountWithGame(RolesModal, {
      state: must(gameWithSeats(7), as("st"), {
        type: "setEdition",
        editionId: "tb",
      }),
    });
    await open(mounted.ui, "roles");
    return mounted;
  };

  it("toggles a character with Enter and names it for assistive technology", async () => {
    const { wrapper } = await mountRoles();
    const token = wrapper.find('[data-test="roles-option"] .token');
    expect(token.attributes("role")).toBe("button");
    expect(token.attributes("aria-label")).toBeTruthy();
    const was = token.attributes("aria-pressed");
    await token.trigger("keydown", { key: "Enter" });
    const now = wrapper
      .find('[data-test="roles-option"] .token')
      .attributes("aria-pressed");
    expect(now).not.toBe(was);
  });

  it("steps a character's count with the keyboard when duplicates are allowed", async () => {
    const { wrapper } = await mountRoles();
    await wrapper.find('[data-test="roles-multiple"]').setValue(true);
    const selected = wrapper.find('[data-test="roles-option"].selected');
    const plus = selected.find('[data-test="roles-plus"]');
    expect(plus.attributes("role")).toBe("button");
    expect(plus.attributes("aria-label")).toMatch(/^More /);
    await plus.trigger("keyup", { key: " " });
    expect(
      wrapper.find('[data-test="roles-option"].selected').text(),
    ).toContain("x2");
  });

  it("has real buttons for shuffle and pass out", async () => {
    const { wrapper } = await mountRoles();
    for (const name of ["shuffle", "assign-send"]) {
      expect(wrapper.find(`[data-test="roles-${name}"]`).element.tagName).toBe(
        "BUTTON",
      );
    }
  });
});
