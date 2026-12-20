import { describe, it, expect } from "vitest";
import NightOrderModal from "@/components/modals/NightOrderModal.vue";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

const flush = () => new Promise((r) => setTimeout(r));

const mountNight = async (options) => {
  const mounted = mountWithGame(NightOrderModal, options);
  mounted.ui.toggleModal("nightOrder");
  await flush();
  return mounted;
};

/** Trouble Brewing, 7 seats, Alice a Washerwoman, Bob the Imp, Cara a Poisoner. */
const tbNight = () => {
  let s = must(seatedGame(), as("st"), { type: "setSeatCount", count: 7 });
  s = must(s, as("st"), { type: "setEdition", editionId: "tb" });
  for (const [seat, roleId] of [
    ["s1", "washerwoman"],
    ["s2", "imp"],
    ["s3", "poisoner"],
  ]) {
    s = must(s, as("st"), { type: "assignRole", seat, roleId });
  }
  return s;
};

const names = (wrapper, list) =>
  wrapper.findAll(`ul.${list} li:not(.headline) > .name`).map((n) => n.text());

describe("NightOrderModal", () => {
  it("shows the storyteller the sheet with dusk, dawn, info markers and seats", async () => {
    const { wrapper } = await mountNight({ state: tbNight() });
    const first = names(wrapper, "first");
    expect(first[0]).toBe("Dusk");
    expect(first.at(-1)).toBe("Dawn");
    expect(first.join("|")).toContain("Minion info");
    expect(first.join("|")).toContain("Demon info & bluffs");
    const washerwoman = first.find((n) => n.startsWith("Washerwoman"));
    expect(washerwoman).toContain("Alice");
    // only characters in play have seats: no Chef row with a name beneath
    expect(first.find((n) => n.startsWith("Chef"))).toBe("Chef");
    // the Imp doesn't act on the first night but does on the others
    expect(first.find((n) => n.startsWith("Imp"))).toBeUndefined();
    expect(names(wrapper, "other").find((n) => n.startsWith("Imp"))).toContain(
      "Bob",
    );
  });

  it("shows a player the script's sheet without seats or ticks", async () => {
    const { wrapper } = await mountNight({ state: tbNight(), me: "p1" });
    const first = names(wrapper, "first");
    expect(first).toContain("Washerwoman");
    expect(first.join("|")).not.toContain("Alice");
    expect(first).toContain("Minion info");
    expect(wrapper.find(".option").exists()).toBe(false);
  });

  it("ticks a seat as responded for the storyteller", async () => {
    const { wrapper, client } = await mountNight({ state: tbNight() });
    const alice = () =>
      wrapper.findAll("ul.first .option").find((o) => o.text() === "Alice");
    await alice().trigger("click");
    await flush();
    expect(client.view.value.grimoire.nightProgress.s1.washerwoman).toBe(true);
    await alice().trigger("click");
    await flush();
    expect(client.view.value.grimoire.nightProgress.s1.washerwoman).toBe(false);
  });

  it("renders a malicious custom reminder as inert text (#2)", async () => {
    const state = must(seatedGame(), as("st"), {
      type: "loadScript",
      roles: [
        {
          id: "evil",
          name: "Evil",
          team: "townsfolk",
          ability: "Be evil.",
          firstNight: 1,
          firstNightReminder:
            '<img src=x onerror="alert(1)"><script>alert(2)</script> *bold*',
        },
      ],
      meta: { name: "Custom" },
    });
    const { wrapper } = await mountNight({ state });
    const reminder = wrapper.find(".first .townsfolk .reminder");
    expect(reminder.exists()).toBe(true);
    expect(reminder.find("img").exists()).toBe(false);
    expect(reminder.find("script").exists()).toBe(false);
    expect(reminder.find("b").text()).toBe("bold");
    expect(reminder.text()).toContain("<img src=x");
  });
});

describe("NightOrderModal wake entry (#397)", () => {
  it("opens the Wake panel for the seats holding the character", async () => {
    const { wrapper, ui } = await mountNight({ state: tbNight() });
    const btn = wrapper.find(
      'ul.first [data-test="night-order-wake"][data-role="washerwoman"]',
    );
    await btn.trigger("click");
    expect(ui.wakeSeats).toEqual(["s1"]);
    // only characters in play get an entry
    expect(
      wrapper
        .find('ul.first [data-test="night-order-wake"][data-role="chef"]')
        .exists(),
    ).toBe(false);
    await wrapper
      .find('ul.other [data-test="night-order-wake"][data-role="imp"]')
      .trigger("click");
    expect(ui.wakeSeats).toEqual(["s2"]);
  });

  it("has no entry for a character held only by an empty seat", async () => {
    const state = must(tbNight(), as("st"), {
      type: "assignRole",
      seat: "s7",
      roleId: "chef",
    });
    const { wrapper } = await mountNight({ state });
    expect(
      wrapper
        .find('ul.first [data-test="night-order-wake"][data-role="chef"]')
        .exists(),
    ).toBe(false);
  });

  it("is hidden from players", async () => {
    const { wrapper } = await mountNight({ state: tbNight(), me: "p1" });
    expect(wrapper.find('[data-test="night-order-wake"]').exists()).toBe(false);
  });
});
