import { describe, it, expect, vi } from "vitest";
import { shallowMount } from "@vue/test-utils";
import Menu from "@/components/Menu.vue";
import { dialog } from "@/utils/dialog";
import { createTestStore } from "../../helpers/store";

const mountMenu = () => {
  const store = createTestStore();
  const wrapper = shallowMount(Menu, {
    global: { plugins: [store], stubs: { "font-awesome-icon": true } },
  });
  return { store, wrapper };
};

describe("Menu: join session", () => {
  it("does nothing when the join prompt is cancelled (#10)", async () => {
    vi.spyOn(dialog, "prompt").mockResolvedValue(null);
    const { store, wrapper } = mountMenu();
    await expect(wrapper.vm.joinSession()).resolves.toBeUndefined();
    expect(store.state.session.sessionId).toBe("");
  });

  it("joins the session typed into the prompt", async () => {
    vi.spyOn(dialog, "prompt").mockResolvedValue("MyGame");
    const { store, wrapper } = mountMenu();
    await wrapper.vm.joinSession();
    expect(store.state.session.sessionId).toBe("mygame");
    expect(store.state.session.isSpectator).toBe(true);
  });

  it("accepts a full session link and uses the part after #", async () => {
    vi.spyOn(dialog, "prompt").mockResolvedValue(
      "https://clocktower.live/#abc123",
    );
    const { store, wrapper } = mountMenu();
    await wrapper.vm.joinSession();
    expect(store.state.session.sessionId).toBe("abc123");
  });
});
