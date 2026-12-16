import { describe, it, expect, vi } from "vitest";
import { shallowMount } from "@vue/test-utils";
import {
  generateSessionId,
  SESSION_ID_ALPHABET,
  SESSION_ID_LENGTH,
} from "@/utils/sessionId";
import Menu from "@/components/Menu.vue";
import { dialog } from "@/utils/dialog";
import { createTestStore } from "../../helpers/store";

describe("generateSessionId (#5)", () => {
  it("is 10 characters from an alphabet without look-alikes", () => {
    for (let i = 0; i < 200; i++) {
      const id = generateSessionId();
      expect(id).toHaveLength(SESSION_ID_LENGTH);
      expect(id).toMatch(/^[a-z2-9]+$/);
      expect(id).not.toMatch(/[01ilo]/);
    }
  });

  it("survives the session store's normalisation unchanged", () => {
    const store = createTestStore();
    const id = generateSessionId();
    store.commit("session/setSessionId", id);
    expect(store.state.session.sessionId).toBe(id);
  });

  it("uses crypto.getRandomValues, not Math.random", () => {
    const spy = vi.spyOn(globalThis.crypto, "getRandomValues");
    const random = vi.spyOn(Math, "random");
    generateSessionId();
    expect(spy).toHaveBeenCalled();
    expect(random).not.toHaveBeenCalled();
  });

  it("maps bytes onto the alphabet, skipping biased ones", () => {
    const size = SESSION_ID_ALPHABET.length;
    const limit = 256 - (256 % size);
    // the first byte is out of range and must be skipped
    const bytes = [limit, 0, 1, size, 255, 2];
    const crypto = {
      getRandomValues: (array) => {
        array.set(bytes.slice(0, array.length));
        return array;
      },
    };
    expect(generateSessionId(4, crypto)).toBe(
      SESSION_ID_ALPHABET[0] +
        SESSION_ID_ALPHABET[1] +
        SESSION_ID_ALPHABET[0] +
        SESSION_ID_ALPHABET[2],
    );
  });

  it("is offered as the default when hosting a session", async () => {
    const prompt = vi
      .spyOn(dialog, "prompt")
      .mockImplementation(async (message, defaultValue) => defaultValue);
    const store = createTestStore();
    const wrapper = shallowMount(Menu, {
      global: { plugins: [store], stubs: { "font-awesome-icon": true } },
    });
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText: vi.fn() },
    });
    await wrapper.vm.hostSession();
    const offered = prompt.mock.calls[0][1];
    expect(offered).toMatch(/^[a-z2-9]{10}$/);
    expect(store.state.session.sessionId).toBe(offered);
    expect(store.state.session.isSpectator).toBe(false);
  });
});
