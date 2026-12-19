import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";
import { fileURLToPath } from "node:url";

// The game server, which the dev server and `vite preview` proxy /api, /v2
// and /avatars (uploaded avatars, #150) to: the app talks to its own origin,
// as in production (ADR 0002), so the session cookie works without CORS.
const GAME_SERVER = process.env.GAME_SERVER_URL || "http://localhost:8001";
const proxy = {
  "/api": { target: GAME_SERVER },
  "/v2": { target: GAME_SERVER, ws: true },
  "/avatars": { target: GAME_SERVER },
};

// Absolute URL of this instance for the og: tags in index.html (link previews
// need absolute URLs); set VITE_SITE_URL at build time for another host.
const SITE_URL = (
  process.env.VITE_SITE_URL || "https://play.ottawaplaysbotc.com"
).replace(/\/+$/, "");

export default defineConfig({
  plugins: [
    {
      name: "site-url",
      transformIndexHtml: (html) => html.replaceAll("%SITE_URL%", SITE_URL),
    },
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
  // listen on all interfaces so phones on the LAN can open the app
  server: { port: 8080, host: true, proxy },
  preview: { proxy },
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
