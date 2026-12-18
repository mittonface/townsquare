// ESLint flat config (ESLint 9+). The files linted are the ones the lint
// scripts in package.json name; this file decides which rules apply to them.
const { defineConfig } = require("eslint/config");
const js = require("@eslint/js");
const pluginVue = require("eslint-plugin-vue");
const tseslint = require("typescript-eslint");
const prettier = require("@vue/eslint-config-prettier");
const globals = require("globals");

const production = process.env.NODE_ENV === "production";

module.exports = defineConfig([
  js.configs.recommended,
  pluginVue.configs["flat/essential"],
  {
    languageOptions: {
      ecmaVersion: 2022,
      sourceType: "module",
      globals: { ...globals.browser, ...globals.node },
    },
    rules: {
      "no-console": production ? "warn" : "off",
      "no-debugger": production ? "warn" : "off",
      "vue/multi-word-component-names": "off",
      "vue/no-reserved-component-names": "off",
      "no-undef": "off",
    },
  },
  {
    files: ["**/*.ts"],
    extends: [tseslint.configs.recommended],
    rules: {
      "@typescript-eslint/no-non-null-assertion": "off",
    },
  },
  {
    // `<script lang="ts">` in components: vue-eslint-parser hands the script
    // to the TypeScript parser (plain `<script>` parses as before)
    files: ["**/*.vue"],
    languageOptions: {
      parserOptions: { parser: tseslint.parser },
    },
  },
  // last, so it turns off the rules that would fight Prettier
  prettier,
]);
