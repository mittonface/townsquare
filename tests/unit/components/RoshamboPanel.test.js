import { describe, expect, it } from "vitest";
import { nextTick } from "vue";
import RoshamboPanel from "@/components/RoshamboPanel.vue";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

// #352: p1 (Alice, s1) against p2 (Bob, s2); p3 (Cara) and "spec" watch
const started = () =>
  must(seatedGame(), as("st"), { type: "startRoshambo", a: "s1", b: "s2" });

const choose = (state, who, choice) =>
  must(state, as(who), { type: "chooseRoshambo", choice });

const find = (wrapper, test) => wrapper.find(`[data-test="${test}"]`);

describe("RoshamboPanel (#352)", () => {
  it("names both players and shows everyone it is under way", () => {
    for (const me of ["st", "p3", "spec"]) {
      const { wrapper } = mountWithGame(RoshamboPanel, {
        state: started(),
        me,
      });
      expect(find(wrapper, "roshambo-side-a").text()).toContain("Alice");
      expect(find(wrapper, "roshambo-side-b").text()).toContain("Bob");
      expect(find(wrapper, "roshambo-round").text()).toBe("round 1");
      // no buttons for anyone but the two players
      expect(find(wrapper, "roshambo-choices").exists()).toBe(false);
    }
  });

  it("gives the two players Rock / Paper / Scissors, locked once chosen", async () => {
    const { wrapper, client } = mountWithGame(RoshamboPanel, {
      state: started(),
      me: "p1",
    });
    const buttons = find(wrapper, "roshambo-choices").findAll("button");
    expect(buttons.map((b) => b.text())).toEqual(["Rock", "Paper", "Scissors"]);
    await find(wrapper, "roshambo-choose-paper").trigger("click");
    await nextTick();
    expect(client.view.value.roshamboChoice).toBe("paper");
    expect(find(wrapper, "roshambo-choices").exists()).toBe(false);
    expect(find(wrapper, "roshambo-mine").text()).toContain("You chose Paper");
    expect(find(wrapper, "roshambo-mine").text()).toContain("Bob");
    expect(find(wrapper, "roshambo-status-a").attributes("data-chosen")).toBe(
      "true",
    );
  });

  it("shows others who is ready, never what they chose", () => {
    const state = choose(started(), "p1", "scissors");
    for (const me of ["st", "p2", "p3", "spec"]) {
      const { wrapper } = mountWithGame(RoshamboPanel, { state, me });
      expect(find(wrapper, "roshambo-status-a").text()).toContain("Ready");
      expect(find(wrapper, "roshambo-status-b").text()).toContain("Choosing");
      // (p2's own buttons offer Scissors; nothing else names it)
      const panel = wrapper
        .html()
        .replace(/<div[^>]*roshambo-choices[\s\S]*$/, "");
      expect(panel).not.toMatch(/scissors/i);
      expect(find(wrapper, "roshambo-mine").exists()).toBe(false);
      expect(find(wrapper, "roshambo-reveal-a").exists()).toBe(false);
    }
  });

  it("reveals both choices and the winner to everyone at once", () => {
    const state = choose(choose(started(), "p1", "rock"), "p2", "scissors");
    for (const me of ["st", "p1", "p2", "p3", "spec"]) {
      const { wrapper } = mountWithGame(RoshamboPanel, { state, me });
      expect(find(wrapper, "roshambo-reveal-a").attributes("data-choice")).toBe(
        "rock",
      );
      expect(find(wrapper, "roshambo-reveal-b").attributes("data-choice")).toBe(
        "scissors",
      );
      expect(find(wrapper, "roshambo-result").text()).toBe("Alice wins!");
      expect(find(wrapper, "roshambo-choices").exists()).toBe(false);
    }
  });

  it("asks for a new round after a tie", () => {
    const state = choose(choose(started(), "p1", "rock"), "p2", "rock");
    const { wrapper } = mountWithGame(RoshamboPanel, { state, me: "p2" });
    expect(find(wrapper, "roshambo-result").text()).toBe(
      "A tie! Choose again.",
    );
    expect(find(wrapper, "roshambo-round").text()).toBe("round 2");
    expect(find(wrapper, "roshambo-choices").exists()).toBe(true);
  });

  it("lets the storyteller restart or cancel it, and nobody else", async () => {
    for (const me of ["p1", "p3", "spec"]) {
      const { wrapper } = mountWithGame(RoshamboPanel, {
        state: started(),
        me,
      });
      expect(find(wrapper, "roshambo-end").exists()).toBe(false);
      expect(find(wrapper, "roshambo-restart").exists()).toBe(false);
    }
    const chosen = choose(started(), "p1", "rock");
    const { wrapper, client } = mountWithGame(RoshamboPanel, { state: chosen });
    expect(find(wrapper, "roshambo-end").text()).toBe("Cancel");
    await find(wrapper, "roshambo-restart").trigger("click");
    await nextTick();
    expect(client.view.value.public.roshambo.chosen).toEqual({
      a: false,
      b: false,
    });
    await find(wrapper, "roshambo-end").trigger("click");
    await nextTick();
    expect(client.view.value.public.roshambo).toBeNull();
  });

  it("closes a finished one", () => {
    const state = choose(choose(started(), "p1", "rock"), "p2", "paper");
    const { wrapper } = mountWithGame(RoshamboPanel, { state });
    expect(find(wrapper, "roshambo-end").text()).toBe("Close");
    expect(find(wrapper, "roshambo-result").text()).toBe("Bob wins!");
  });
});
