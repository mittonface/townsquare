// @vitest-environment node
import { describe, it, expect } from "vitest";
import { createRequire } from "node:module";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const { createOriginCheck } = require("../../server/validation.js");
const { loadConfig } = require("../../server/config.js");
const INDEX = fileURLToPath(new URL("../../server/index.js", import.meta.url));

describe("createOriginCheck", () => {
  const check = createOriginCheck();

  it.each([
    "http://localhost",
    "http://localhost:8080",
    "https://LOCALHOST:5173",
  ])("accepts %s by default", (origin) => {
    expect(check(origin)).toBe(true);
  });

  // the default is local development only (#320): no other site's pages
  it.each([
    undefined,
    "",
    "null",
    "not a url",
    "https://someone.github.io",
    "https://clocktower.live",
    "http://localhost.evil.com",
    "http://evil.localhost",
    "file://localhost",
  ])("rejects %s by default", (origin) => {
    expect(check(origin)).toBe(false);
  });

  it("escapes regex characters in patterns", () => {
    expect(createOriginCheck(["a.b"])("https://axb")).toBe(false);
  });

  it("matches one DNS label per *", () => {
    const wildcard = createOriginCheck(["*.example.org"]);
    expect(wildcard("https://game.example.org")).toBe(true);
    expect(wildcard("https://a.b.example.org")).toBe(false);
    expect(wildcard("https://example.org")).toBe(false);
  });
});

describe("loadConfig input settings", () => {
  const env = { NODE_ENV: "development" };

  it("splits ALLOWED_ORIGINS on commas", () => {
    expect(
      loadConfig({ ...env, ALLOWED_ORIGINS: " a.com, *.b.org ,," })
        .allowedOrigins,
    ).toEqual(["a.com", "*.b.org"]);
  });

  it("leaves the defaults to createServer when unset", () => {
    const config = loadConfig(env);
    expect(config.allowedOrigins).toBe(undefined);
    expect(config.maxPayload).toBe(undefined);
  });

  it("keeps avatars in AVATAR_BUCKET, else AVATAR_DIR, else a temporary directory in development only (#150)", () => {
    const readFile = (file) => `contents of ${file}`;
    const prod = {
      NODE_ENV: "production",
      TLS: "off",
      ALLOWED_ORIGINS: "https://x.y",
    };
    expect(
      loadConfig(
        { ...prod, AVATAR_BUCKET: "b", AVATAR_BUCKET_REGION: "ca-central-1" },
        { readFile },
      ).avatars,
    ).toEqual({ bucket: "b", region: "ca-central-1" });
    expect(
      loadConfig({ ...prod, AVATAR_DIR: "/srv/avatars" }, { readFile }).avatars,
    ).toEqual({ dir: "/srv/avatars" });
    expect(loadConfig(prod, { readFile }).avatars).toBeUndefined();
    expect(loadConfig(env).avatars.dir).toMatch(/townsquare-avatars$/);
  });

  it("takes an S3-compatible endpoint, path-style unless told otherwise (#391)", () => {
    const readFile = (file) => `contents of ${file}`;
    const prod = {
      NODE_ENV: "production",
      TLS: "off",
      ALLOWED_ORIGINS: "https://x.y",
      AVATAR_BUCKET: "b",
    };
    expect(
      loadConfig(
        { ...prod, AVATAR_S3_ENDPOINT: "http://minio:9000" },
        { readFile },
      ).avatars,
    ).toEqual({
      bucket: "b",
      region: "us-east-1",
      endpoint: "http://minio:9000",
      forcePathStyle: true,
    });
    expect(
      loadConfig(
        {
          ...prod,
          AVATAR_S3_ENDPOINT: "https://acct.r2.cloudflarestorage.com",
          AVATAR_BUCKET_REGION: "auto",
          AVATAR_S3_FORCE_PATH_STYLE: "false",
        },
        { readFile },
      ).avatars,
    ).toEqual({
      bucket: "b",
      region: "auto",
      endpoint: "https://acct.r2.cloudflarestorage.com",
      forcePathStyle: false,
    });
    expect(() =>
      loadConfig({ ...prod, AVATAR_S3_ENDPOINT: "minio:9000" }, { readFile }),
    ).toThrow(/AVATAR_S3_ENDPOINT must be an http\(s\) URL/);
    expect(() =>
      loadConfig(
        {
          ...prod,
          AVATAR_S3_ENDPOINT: "http://minio:9000",
          AVATAR_S3_FORCE_PATH_STYLE: "yes",
        },
        { readFile },
      ),
    ).toThrow(/AVATAR_S3_FORCE_PATH_STYLE must be true or false/);
  });

  it("refuses to run in production without ALLOWED_ORIGINS", () => {
    // fail closed: the default accepts localhost pages
    const readFile = (file) => `contents of ${file}`;
    for (const ALLOWED_ORIGINS of [undefined, "", " , "]) {
      expect(() =>
        loadConfig({ NODE_ENV: "production", ALLOWED_ORIGINS }, { readFile }),
      ).toThrow(/ALLOWED_ORIGINS must be set in production/);
    }
    expect(
      loadConfig(
        {
          NODE_ENV: "production",
          TLS: "off",
          ALLOWED_ORIGINS: "https://play.example",
        },
        { readFile },
      ).allowedOrigins,
    ).toEqual(["https://play.example"]);
  });

  it("exits with a clear error when started in production without ALLOWED_ORIGINS", () => {
    const result = spawnSync(process.execPath, [INDEX], {
      env: {
        PATH: process.env.PATH,
        NODE_ENV: "production",
        TLS_CERT: "/nonexistent/cert.pem",
        TLS_KEY: "/nonexistent/key.pem",
        PORT: "0",
      },
      encoding: "utf8",
      timeout: 10000,
    });
    expect(result.status).toBe(1);
    expect(result.stderr).toMatch(/ALLOWED_ORIGINS must be set in production/);
  });

  it("reads MAX_PAYLOAD", () => {
    expect(loadConfig({ ...env, MAX_PAYLOAD: "2048" }).maxPayload).toBe(2048);
  });
});
