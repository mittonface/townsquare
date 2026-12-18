// The end-of-game flow (#242): the storyteller's Reveal Grimoire screen and
// the result players are shown.
import { describe, expect, it, vi } from "vitest";
import { nextTick } from "vue";
import RevealModal from "@/components/modals/RevealModal.vue";
import GameResultBanner from "@/components/GameResultBanner.vue";
import { dialog } from "@/utils/dialog";
import { seatRole } from "@/game/helpers.ts";
import { view as viewOf } from "../../../engine/index.ts";
import { as, must, mountWithGame, seatedGame } from "../../helpers/game.ts";

/** Characters on s1-s3, and p1's notebook guess about s2. */
function game() {
  let s = must(seatedGame(), as("st"), {
    type: "assignRoles",
    roles: { s1: "imp", s2: "chef", s3: "empath" },
  });
  s = must(s, as("p1"), {
    type: "saveNotebook",
    notebook: { roles: { s2: "imp" }, reminders: {}, notes: "hmm" },
  });
  return s;
}

const seats = (wrapper) => wrapper.findAll('[data-test="reveal-seat"]');
const seatNamed = (wrapper, name) =>
  seats(wrapper).find((s) => s.attributes("data-seat-name") === name);

describe("RevealModal", () => {
  it("asks who won, then ends the game for that side", async () => {
    const { wrapper, client, ui } = mountWithGame(RevealModal, {
      state: game(),
    });
    ui.openReveal();
    await nextTick();
    expect(seats(wrapper)).toHaveLength(0);
    const confirm = vi.spyOn(dialog, "confirm").mockResolvedValue(true);
    await wrapper.find('[data-test="reveal-winner-evil"]').trigger("click");
    await vi.waitFor(() =>
      expect(client.view.value.public.result).toEqual({ winner: "evil" }),
    );
    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("Evil"));
    await nextTick();
    expect(wrapper.find('[data-test="reveal-result"]').text()).toBe(
      "Evil wins",
    );
  });

  it("does nothing when the confirmation is declined", async () => {
    const { wrapper, client, ui } = mountWithGame(RevealModal, {
      state: game(),
    });
    ui.openReveal();
    await nextTick();
    vi.spyOn(dialog, "confirm").mockResolvedValue(false);
    await wrapper.find('[data-test="reveal-winner-good"]').trigger("click");
    await nextTick();
    expect(client.view.value.public.result).toBeNull();
  });

  it("reveals the characters one by one, then all", async () => {
    const state = must(game(), as("st"), { type: "endGame", winner: "good" });
    const { wrapper, client, ui } = mountWithGame(RevealModal, { state });
    ui.openReveal();
    await nextTick();
    expect(seats(wrapper)).toHaveLength(4);
    expect(seatNamed(wrapper, "Alice").attributes("data-revealed")).toBe(
      "false",
    );
    await seatNamed(wrapper, "Alice").find("button").trigger("click");
    await vi.waitFor(() =>
      expect(client.view.value.public.revealedRoles).toEqual({
        s1: { roleId: "imp", alignment: 0 },
      }),
    );
    await nextTick();
    expect(seatNamed(wrapper, "Alice").attributes("data-revealed")).toBe(
      "true",
    );
    // the empty seat has no character to reveal
    expect(
      seatNamed(wrapper, "Dan").find("button").attributes("disabled"),
    ).toBeDefined();
    await wrapper.find('[data-test="reveal-all"]').trigger("click");
    await vi.waitFor(() =>
      expect(Object.keys(client.view.value.public.revealedRoles)).toEqual([
        "s1",
        "s2",
        "s3",
      ]),
    );
    await nextTick();
    expect(
      wrapper.find('[data-test="reveal-all"]').attributes("disabled"),
    ).toBeDefined();
  });

  it("shows players nothing", async () => {
    const { wrapper, ui } = mountWithGame(RevealModal, {
      state: game(),
      me: "p1",
    });
    ui.openReveal();
    await nextTick();
    expect(wrapper.find('[data-test="reveal-winner-good"]').exists()).toBe(
      false,
    );
  });
});

describe("GameResultBanner", () => {
  it("tells players who won until they close it", async () => {
    const { wrapper, client } = mountWithGame(GameResultBanner, {
      state: game(),
      me: "p2",
    });
    expect(wrapper.find('[data-test="game-result-banner"]').exists()).toBe(
      false,
    );
    client.act(as("st"), { type: "endGame", winner: "good" });
    await nextTick();
    expect(wrapper.find('[data-test="game-result-winner"]').text()).toBe(
      "Good wins!",
    );
    await wrapper.find('[data-test="game-result-close"]').trigger("click");
    expect(wrapper.find('[data-test="game-result-banner"]').exists()).toBe(
      false,
    );
  });

  it("isn't shown to storytellers (they have the reveal screen)", () => {
    const state = must(game(), as("st"), { type: "endGame", winner: "good" });
    const { wrapper } = mountWithGame(GameResultBanner, { state });
    expect(wrapper.find('[data-test="game-result-banner"]').exists()).toBe(
      false,
    );
  });
});

describe("seatRole", () => {
  it("shows a player a revealed character, and no other", () => {
    let s = must(game(), as("st"), { type: "endGame", winner: "evil" });
    s = must(s, as("st"), { type: "revealSeat", seat: "s3" });
    const v = viewOf(s, "p1");
    expect(seatRole(v, "s3")?.role.id).toBe("empath");
    expect(seatRole(v, "s2")).toBeNull();
    // the notebook (and its guess about s2) was cleared at the end
    expect(v.notebook).toBeNull();
  });
});
