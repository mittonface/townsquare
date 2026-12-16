import { beforeEach } from "vitest";
import { config } from "@vue/test-utils";
import DialogPlugin, { reset as resetDialogs } from "@/utils/dialog";

// Node >= 22 defines an experimental global `localStorage` that shadows
// jsdom's (and is unusable without --localstorage-file). Use jsdom's.
if (globalThis.jsdom) {
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: globalThis.jsdom.window.localStorage,
  });
}

// components use this.$dialog (in-app alert / confirm / prompt / toast)
config.global.plugins.push(DialogPlugin);

beforeEach(() => {
  resetDialogs();
  if (globalThis.jsdom) localStorage.clear();
});
