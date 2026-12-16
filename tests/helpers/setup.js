import { vi, beforeEach } from "vitest";
import Vue from "vue";
import DialogPlugin, { reset as resetDialogs } from "@/utils/dialog";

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

// components use this.$dialog (in-app alert / confirm / prompt / toast)
Vue.use(DialogPlugin);

beforeEach(() => {
  resetDialogs();
  if (globalThis.jsdom) localStorage.clear();
});
