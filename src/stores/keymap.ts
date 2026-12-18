/**
 * The user's keyboard shortcuts (#309): their changes to the default keys,
 * kept per browser in localStorage (one versioned key, see
 * src/utils/keymap.ts). App.vue's key handler and the cog menu's badges read
 * the keys from here, so a rebind changes both at once.
 */
import { defineStore } from "pinia";
import { ref, watch } from "vue";
import {
  KEYMAP_KEY,
  actionDef,
  clashes as clashesIn,
  cleanOverrides,
  isAssignable,
  keyFor as keyIn,
  normalizeKey,
  parseOverrides,
  resolveAction as resolveIn,
  serializeOverrides,
  type ActionId,
  type Context,
  type Overrides,
} from "../utils/keymap";

function load(): string | null {
  try {
    return localStorage.getItem(KEYMAP_KEY);
  } catch {
    return null;
  }
}

function save(value: string | null) {
  try {
    if (value === null) localStorage.removeItem(KEYMAP_KEY);
    else localStorage.setItem(KEYMAP_KEY, value);
  } catch {
    // a full or blocked storage only forgets the shortcuts
  }
}

export const useKeymapStore = defineStore("keymap", () => {
  const overrides = ref<Overrides>(parseOverrides(load()));

  // `sync`, so a reload right after a change keeps it
  watch(overrides, (o) => save(serializeOverrides(o)), {
    deep: true,
    flush: "sync",
  });

  /** Replace the overrides (only the ones worth keeping stay). */
  function set(next: Overrides) {
    overrides.value = cleanOverrides(next);
  }

  /** The key action `id` is on now, or null. */
  function keyFor(id: ActionId): string | null {
    return keyIn(id, overrides.value);
  }

  /** The actions `id` would clash with on `key`. */
  function clashes(id: ActionId, key: string): ActionId[] {
    return clashesIn(id, key, overrides.value);
  }

  /** The action `key` runs when `contexts` hold, if any. */
  function resolveAction(key: string, contexts: ReadonlySet<Context>) {
    return resolveIn(key, contexts, overrides.value);
  }

  /**
   * Put action `id` on `key`. A clash is left to the caller (see `swap`
   * and `clear`); a fixed key or an action that can't be rebound is refused.
   */
  function rebind(id: ActionId, key: string): boolean {
    const k = normalizeKey(key);
    if (!actionDef(id).rebindable || !isAssignable(k)) return false;
    set({ ...overrides.value, [id]: k });
    return true;
  }

  /** Leave action `id` without a key. */
  function clear(id: ActionId) {
    if (!actionDef(id).rebindable) return;
    set({ ...overrides.value, [id]: null });
  }

  /** Action `id` takes `other`'s key, and `other` takes `id`'s. */
  function swap(id: ActionId, other: ActionId) {
    if (!actionDef(id).rebindable || !actionDef(other).rebindable) return;
    set({ ...overrides.value, [id]: keyFor(other), [other]: keyFor(id) });
  }

  /** Action `id` back on its default key. */
  function reset(id: ActionId) {
    const next = { ...overrides.value };
    delete next[id];
    set(next);
  }

  /** Every action back on its default key. */
  function resetAll() {
    overrides.value = {};
  }

  return {
    overrides,
    keyFor,
    clashes,
    resolveAction,
    rebind,
    clear,
    swap,
    reset,
    resetAll,
  };
});

export type KeymapStore = ReturnType<typeof useKeymapStore>;
