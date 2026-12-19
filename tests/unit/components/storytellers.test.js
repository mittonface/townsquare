import { describe, expect, it, vi } from "vitest";
import StorytellerList from "@/components/StorytellerList.vue";
import StorytellerNotices from "@/components/StorytellerNotices.vue";
import { dialog, state as dialogs } from "@/utils/dialog";
import {
  SYSTEM,
  as,
  must,
  mountWithGame,
  seatedGame,
} from "../../helpers/game.ts";

const flush = () => new Promise((r) => setTimeout(r));

/** seatedGame() with spec promoted: storytellers st and spec. */
const twoStorytellers = () => {
  const s = must(seatedGame(), as("st"), {
    type: "requestPromotion",
    member: "spec",
  });
  return must(s, as("spec"), {
    type: "respondToPromotion",
    request: s.requests[0].id,
    accept: true,
  });
};

/** seatedGame() with the storyteller gone and claims open. */
const claimable = () => {
  const s = must(seatedGame(), SYSTEM, {
    type: "setConnected",
    member: "st",
    connected: false,
  });
  return must(s, SYSTEM, { type: "openStorytellerClaims" });
};

const texts = (wrapper, selector) =>
  wrapper.findAll(selector).map((w) => w.text());

describe("StorytellerList", () => {
  it("lists storytellers, players and spectators to a storyteller", () => {
    const { wrapper } = mountWithGame(StorytellerList, {
      state: seatedGame(),
    });
    expect(texts(wrapper, '[data-test="storyteller"]')).toEqual([
      expect.stringContaining("Storyteller (you)"),
    ]);
    expect(texts(wrapper, '[data-test="invite-candidate"]')).toEqual([
      "Alice",
      "Bob",
      "Cara",
      "Spectator (spectator)",
    ]);
  });

  it("shows members' pronouns after their names (#307)", () => {
    let state = must(seatedGame(), SYSTEM, {
      type: "setMemberPronouns",
      member: "spec",
      pronouns: "they/them",
    });
    state = must(state, SYSTEM, {
      type: "setMemberPronouns",
      member: "st",
      pronouns: "he/him",
    });
    const { wrapper } = mountWithGame(StorytellerList, { state });
    expect(texts(wrapper, '[data-test="storyteller"] .pronouns')).toEqual([
      "he/him",
    ]);
    expect(texts(wrapper, '[data-test="invite-candidate"] .pronouns')).toEqual([
      "they/them",
    ]);
  });

  it("shows nothing to a player", () => {
    const { wrapper } = mountWithGame(StorytellerList, {
      state: seatedGame(),
      me: "p1",
    });
    expect(wrapper.findAll("li")).toHaveLength(0);
  });

  it("invites a spectator without showing them to players", async () => {
    const { wrapper, client } = mountWithGame(StorytellerList, {
      state: seatedGame(),
    });
    const spec = wrapper
      .findAll('[data-test="invite-candidate"]')
      .find((li) => li.text().includes("Spectator"));
    await spec.trigger("click");
    await flush();
    expect(client.view.value.requests).toMatchObject([
      { from: "st", to: "spec" },
    ]);
    expect(spec.text()).toContain("Invited");
    expect(dialogs.toasts.map((t) => t.message)).toContain(
      "Invited Spectator to be a co-storyteller",
    );
  });

  it("removes another storyteller after a confirmation", async () => {
    vi.spyOn(dialog, "confirm").mockResolvedValue(true);
    const { wrapper, client } = mountWithGame(StorytellerList, {
      state: twoStorytellers(),
    });
    const removes = wrapper.findAll('[data-test="remove-storyteller"]');
    expect(removes).toHaveLength(1);
    await removes[0].trigger("click");
    await flush();
    const spec = client.view.value.members.find((m) => m.id === "spec");
    expect(spec.kind).toBe("spectator");
  });

  it("steps down after a confirmation", async () => {
    vi.spyOn(dialog, "confirm").mockResolvedValue(true);
    const { wrapper, client } = mountWithGame(StorytellerList, {
      state: twoStorytellers(),
    });
    await wrapper.find('[data-test="step-down"]').trigger("click");
    await flush();
    expect(client.view.value.me.kind).toBe("spectator");
    expect(wrapper.findAll("li")).toHaveLength(0);
  });
});

describe("StorytellerNotices", () => {
  it("asks the invitee to accept, and they leave their seat", async () => {
    const state = must(seatedGame(), as("st"), {
      type: "requestPromotion",
      member: "p1",
    });
    const { wrapper, client } = mountWithGame(StorytellerNotices, {
      state,
      me: "p1",
    });
    const prompt = wrapper.find('[data-test="promotion-request"]');
    expect(prompt.text()).toContain(
      "Storyteller invites you to be a co-storyteller",
    );
    expect(prompt.text()).toContain("You will leave your seat");
    await wrapper.find('[data-test="promotion-accept"]').trigger("click");
    await flush();
    expect(client.view.value.me.kind).toBe("storyteller");
    expect(client.view.value.public.seatsById.s1.occupant).toBeNull();
    expect(wrapper.find('[data-test="promotion-request"]').exists()).toBe(
      false,
    );
    expect(dialogs.toasts.map((t) => t.message)).toContain(
      "Alice is now a storyteller",
    );
  });

  it("toasts the Ferryman's announcement to whoever is watching (#357)", async () => {
    const { client } = mountWithGame(StorytellerNotices, {
      state: seatedGame(),
    });
    await client.send({ type: "restoreGhostVotes", announce: false });
    await flush();
    expect(dialogs.toasts).toEqual([]);
    await client.send({ type: "restoreGhostVotes", announce: true });
    await flush();
    expect(dialogs.toasts.map((t) => t.message)).toContain(
      "The Ferryman returns the dead's vote tokens",
    );
  });

  it("lets the invitee decline", async () => {
    const state = must(seatedGame(), as("st"), {
      type: "requestPromotion",
      member: "p1",
    });
    const { wrapper, client } = mountWithGame(StorytellerNotices, {
      state,
      me: "p1",
    });
    await wrapper.find('[data-test="promotion-decline"]').trigger("click");
    await flush();
    expect(client.view.value.me.kind).toBe("player");
    expect(client.view.value.requests).toEqual([]);
  });

  it("shows nobody else the invitation", () => {
    const state = must(seatedGame(), as("st"), {
      type: "requestPromotion",
      member: "p1",
    });
    const { wrapper } = mountWithGame(StorytellerNotices, { state, me: "p2" });
    expect(wrapper.find('[data-test="promotion-request"]').exists()).toBe(
      false,
    );
  });

  it("offers the role once claims are open; the claim tells everyone", async () => {
    const { wrapper, client } = mountWithGame(StorytellerNotices, {
      state: claimable(),
      me: "p2",
    });
    const offer = wrapper.find('[data-test="storyteller-claim"]');
    expect(offer.text()).toContain(
      "The storyteller has left. Claim the storyteller role?",
    );
    await wrapper
      .find('[data-test="storyteller-claim-button"]')
      .trigger("click");
    await flush();
    expect(client.view.value.me.kind).toBe("storyteller");
    expect(client.view.value.grimoire).not.toBeNull();
    expect(wrapper.find('[data-test="storyteller-claim"]').exists()).toBe(
      false,
    );
    expect(dialogs.toasts.map((t) => t.message)).toContain(
      "Bob claimed the storyteller role",
    );
  });

  it("offers nothing while claims are closed", () => {
    const state = must(seatedGame(), SYSTEM, {
      type: "setConnected",
      member: "st",
      connected: false,
    });
    const { wrapper } = mountWithGame(StorytellerNotices, { state, me: "p2" });
    expect(wrapper.find('[data-test="storyteller-claim"]').exists()).toBe(
      false,
    );
  });

  it("doesn't repeat an old notice when the game is first shown", () => {
    const state = must(claimable(), as("p1"), { type: "claimStoryteller" });
    const later = must(state, as("p1"), { type: "setPhase", time: "night" });
    mountWithGame(StorytellerNotices, { state: later, me: "p2" });
    expect(dialogs.toasts).toEqual([]);
  });
});
