import { createStore } from "@/store/createStore";

/** An isolated store with no persistence or socket plugins. */
export const createTestStore = (options = {}) =>
  createStore({ plugins: [], ...options });
