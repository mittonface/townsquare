import { describe, expect, it, vi } from "vitest";
import { PlaceholderGameClient } from "@/game/clientShared";

describe("PlaceholderGameClient (#166)", () => {
  it("shows a frozen empty game, refuses commands and saves nothing", async () => {
    const setItem = vi.spyOn(Storage.prototype, "setItem");
    const client = new PlaceholderGameClient();
    const view = client.view.value;
    expect(client.mode).toBe("local");
    expect(client.me.value).toBeNull();
    expect(view.me).toBeNull();
    expect(view.public.seats).toEqual([]);
    expect(view.public.phase.time).toBe("day");
    expect(Object.isFrozen(view.public)).toBe(true);
    await expect(
      client.send({ type: "setPhase", time: "night" }),
    ).resolves.toEqual({ ok: false, error: "not in a live game" });
    expect(client.view.value).toBe(view);
    client.dispose();
    expect(setItem).not.toHaveBeenCalled();
    setItem.mockRestore();
  });
});
