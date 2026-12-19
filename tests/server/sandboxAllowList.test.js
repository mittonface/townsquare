// @vitest-environment node
// The sandbox allow-list (#248): server/hub/sandbox.js and SANDBOX_ACCOUNTS
// in server/config.js.
import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { sandboxAllowList } = require("../../server/hub/sandbox.js");
const { loadConfig } = require("../../server/config.js");

describe("sandboxAllowList", () => {
  it("allows nobody without a value", () => {
    for (const value of [undefined, null, "", " , ", []]) {
      expect(sandboxAllowList(value)("a")).toBe(false);
      expect(sandboxAllowList(value)("")).toBe(false);
    }
  });

  it("allows exactly the ids listed, separated by commas or spaces", () => {
    const allowed = sandboxAllowList("a, b c\nd");
    for (const id of ["a", "b", "c", "d"]) expect(allowed(id)).toBe(true);
    for (const id of ["e", "a,", "", undefined, "*"]) {
      expect(allowed(id)).toBe(false);
    }
    expect(sandboxAllowList(["x"])("x")).toBe(true);
  });

  it("allows everyone with *", () => {
    expect(sandboxAllowList("*")("anyone")).toBe(true);
  });
});

describe("SANDBOX_ACCOUNTS", () => {
  const readFile = (p) => `contents of ${p}`;
  const sandbox = (env) => loadConfig(env, { readFile }).sandboxAccounts;
  const production = {
    NODE_ENV: "production",
    TLS: "off",
    ALLOWED_ORIGINS: "x.example",
  };

  it("allows everyone in development and nobody elsewhere by default", () => {
    expect(sandbox({ NODE_ENV: "development" })).toBe("*");
    expect(sandbox({ TLS: "off" })).toBeUndefined();
    expect(sandbox(production)).toBeUndefined();
    // infra/site/sandbox.tf stores "none" for an empty list
    expect(
      sandbox({ ...production, SANDBOX_ACCOUNTS: "none" }),
    ).toBeUndefined();
  });

  it("takes the account ids given, in development too", () => {
    expect(sandbox({ ...production, SANDBOX_ACCOUNTS: "a, b" })).toBe("a, b");
    expect(sandbox({ NODE_ENV: "development", SANDBOX_ACCOUNTS: "" })).toBe("");
  });

  it("refuses * in production", () => {
    expect(() => sandbox({ ...production, SANDBOX_ACCOUNTS: "*" })).toThrow(
      /development only/,
    );
  });
});
