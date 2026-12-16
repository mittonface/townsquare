import { describe, it, expect, vi } from "vitest";
import { shallowMount } from "@vue/test-utils";
import Menu from "@/components/Menu.vue";
import { createTestStore } from "../../helpers/store";

const mountMenu = () => {
  const store = createTestStore();
  const wrapper = shallowMount(Menu, {
    store,
    stubs: { "font-awesome-icon": true },
  });
  return { store, wrapper };
};

describe("Menu: join session", () => {
  it("does nothing when the join prompt is cancelled (#10)", () => {
    vi.stubGlobal(
      "prompt",
      vi.fn(() => null),
    );
    const { store, wrapper } = mountMenu();
    expect(() => wrapper.vm.joinSession()).not.toThrow();
    expect(store.state.session.sessionId).toBe("");
  });

  it("joins the session typed into the prompt", () => {
    vi.stubGlobal(
      "prompt",
      vi.fn(() => "MyGame"),
    );
    const { store, wrapper } = mountMenu();
    wrapper.vm.joinSession();
    expect(store.state.session.sessionId).toBe("mygame");
    expect(store.state.session.isSpectator).toBe(true);
  });

  it("accepts a full session link and uses the part after #", () => {
    vi.stubGlobal(
      "prompt",
      vi.fn(() => "https://clocktower.live/#abc123"),
    );
    const { store, wrapper } = mountMenu();
    wrapper.vm.joinSession();
    expect(store.state.session.sessionId).toBe("abc123");
  });
});
