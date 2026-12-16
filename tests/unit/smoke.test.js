import { describe, it, expect } from "vitest";
import { createTestStore } from "../helpers/store";

describe("test harness", () => {
  it("creates isolated stores", () => {
    const a = createTestStore();
    const b = createTestStore();
    a.commit("players/add", "Alice");
    expect(a.state.players.players).toHaveLength(1);
    expect(b.state.players.players).toHaveLength(0);
    expect(a.state.edition.id).toBe("tb");
  });
});
