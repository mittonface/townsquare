/**
 * Test helpers for components that read the game through `useGame()`.
 * See "Testing a converted component" in docs/design/ui-engine-migration.md.
 */
import { vi } from "vitest";
import { mount, type ComponentMountingOptions } from "@vue/test-utils";
import { createPinia, setActivePinia } from "pinia";
import type { Component } from "vue";
import type { GameState, MemberId } from "../../engine/index.ts";
import { createGamePlugin } from "../../src/game/plugin.ts";
import {
  LocalGameClient,
  type LocalGameClientOptions,
  type StorageLike,
} from "../../src/game/localClient.ts";
import { useUiStore, type UiStore } from "../../src/stores/ui.ts";
import { createTestStore } from "./store.js";

export { as, must, seat, seatedGame, SYSTEM } from "../engine/fixtures.ts";

/** An in-memory Storage, so tests don't share localStorage. */
export function memoryStorage(
  initial: Record<string, string> = {},
): StorageLike & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem: (key) => data.get(key) ?? null,
    setItem: (key, value) => void data.set(key, String(value)),
    removeItem: (key) => void data.delete(key),
  };
}

export interface TestClientOptions extends LocalGameClientOptions {
  /** Start from this state. Defaults to a fresh local game. */
  state?: GameState;
  /** Act as this member. Defaults to "st" when `state` is given (the fixtures' storyteller). */
  me?: MemberId;
}

/**
 * A LocalGameClient that saves to memory and records effects instead of
 * performing them: `playSound` and `track` are spies.
 */
export function testClient(options: TestClientOptions = {}) {
  const playSound = vi.fn();
  const track = vi.fn();
  const client = new LocalGameClient({
    storage: memoryStorage(),
    me: options.state ? "st" : undefined,
    playSound,
    track,
    ...options,
  });
  return { client, playSound, track };
}

export interface MountWithGameOptions<P> extends TestClientOptions {
  props?: P;
  /** UI store state to start with, e.g. `{ isImageOptIn: true }`. */
  ui?: Partial<
    Pick<
      UiStore,
      | "zoom"
      | "background"
      | "isPublic"
      | "isMenuOpen"
      | "isNightOrder"
      | "isMuted"
      | "isStatic"
      | "isArtUnofficial"
      | "isImageOptIn"
      | "isMockAssignmentsAllowed"
    >
  >;
  /** Extra mount options (stubs, attachTo, ...). `global.plugins` are added to ours. */
  mount?: ComponentMountingOptions<Component>;
}

/**
 * Mount a component with a LocalGameClient seeded from `state` (default: a
 * fresh game with the local storyteller), a fresh Pinia and, for children
 * that haven't been converted yet, an isolated Vuex store.
 * font-awesome-icon is stubbed.
 */
export function mountWithGame<P extends Record<string, unknown>>(
  component: Component,
  options: MountWithGameOptions<P> = {},
) {
  const {
    props,
    ui: uiState,
    mount: mountOptions = {},
    ...clientOptions
  } = options;
  const { client, playSound, track } = testClient(clientOptions);
  const pinia = createPinia();
  setActivePinia(pinia);
  const ui = useUiStore();
  if (uiState) ui.$patch(uiState);
  const store = createTestStore();
  const wrapper = mount(component, {
    ...mountOptions,
    props,
    global: {
      ...mountOptions.global,
      plugins: [
        pinia,
        createGamePlugin(client),
        store,
        ...(mountOptions.global?.plugins ?? []),
      ],
      stubs: {
        "font-awesome-icon": true,
        ...mountOptions.global?.stubs,
      },
    },
  });
  return { wrapper, client, ui, store, playSound, track };
}
