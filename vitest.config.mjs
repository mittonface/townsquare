import { defineConfig } from "vitest/config";
import vue from "@vitejs/plugin-vue2";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  test: {
    environment: "jsdom",
    include: ["tests/{unit,data,server}/**/*.test.js"],
    setupFiles: ["tests/helpers/setup.js"],
    restoreMocks: true,
    // undo vi.stubGlobal (prompt, WebSocket, ...) after every test
    unstubGlobals: true,
    coverage: {
      provider: "v8",
      include: ["src/**/*.{js,vue}", "server/**/*.js"],
      reporter: ["text-summary", "html"],
    },
  },
});
