import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [
    vue({
      template: {
        // also rewrite <audio src> (e.g. the vote countdown sound) to bundled URLs
        transformAssetUrls: {
          audio: ["src"],
          video: ["src", "poster"],
          source: ["src"],
          img: ["src"],
          image: ["xlink:href", "href"],
          use: ["xlink:href", "href"],
        },
      },
    }),
  ],
  base: "/",
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
    // existing imports omit the .vue extension
    extensions: [".mjs", ".js", ".ts", ".json", ".vue"],
  },
  // listen on all interfaces so phones on the LAN can join as players
  server: { port: 8080, host: true },
  build: { outDir: "dist" },
  test: {
    environment: "jsdom",
    include: [
      "tests/{unit,data,server}/**/*.test.js",
      "tests/unit/**/*.test.ts",
      "tests/engine/**/*.test.ts",
    ],
    setupFiles: ["tests/helpers/setup.js"],
    // with TEST_DATABASE_URL: migrate a template database once per run
    // (tests/server/db/README in tests/README.md)
    globalSetup: ["tests/server/db/globalSetup.js"],
    restoreMocks: true,
    // undo vi.stubGlobal (prompt, WebSocket, ...) after every test
    unstubGlobals: true,
    coverage: {
      provider: "v8",
      include: ["src/**/*.{js,ts,vue}", "server/**/*.js", "engine/**/*.ts"],
      reporter: ["text-summary", "html"],
    },
  },
});
