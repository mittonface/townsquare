import { vi, beforeEach } from "vitest";

// Node >= 22 defines an experimental global `localStorage` that shadows
// jsdom's (and is unusable without --localstorage-file). Use jsdom's.
if (globalThis.jsdom) {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: globalThis.jsdom.window.localStorage,
  });
}

// Globals the app expects from index.html / the browser.
globalThis.gtag = vi.fn();
globalThis.alert = vi.fn();
globalThis.confirm = vi.fn(() => true);
globalThis.prompt = vi.fn(() => null);

beforeEach(() => {
  if (globalThis.jsdom) localStorage.clear();
});
