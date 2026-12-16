import { describe, it, expect, afterEach } from "vitest";
import jinxes from "@/jinxes.json";
import { createTestStore } from "../../helpers/store";

// Iterator helpers (iterator.some(), .map(), ...) only exist in Chrome 122+,
// Firefox 131+ and Safari 18.4+. Node has them, so remove them here to behave
// like an older browser.
const IteratorProto = Object.getPrototypeOf(Object.getPrototypeOf([].values()));
const helpers = ["some", "every", "map", "filter", "find", "forEach", "reduce"];
const saved = Object.fromEntries(helpers.map((h) => [h, IteratorProto[h]]));

afterEach(() => {
  for (const h of helpers) {
    if (saved[h]) IteratorProto[h] = saved[h];
  }
});

describe("browser compatibility", () => {
  it("loads a jinxed custom script without Iterator helpers (#39)", () => {
    for (const h of helpers) delete IteratorProto[h];
    const [{ id: first, jinx }] = jinxes;
    const second = jinx[0].id;
    const store = createTestStore();
    expect(() =>
      store.commit("setCustomRoles", [{ id: first }, { id: second }]),
    ).not.toThrow();
    expect(store.state.npcs.map((n) => n.id)).toContain("djinn");
  });
});
