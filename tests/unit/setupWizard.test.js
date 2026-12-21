// @vitest-environment node
// deploy/compose/setup.sh (#326), run non-interactively: the .env it writes
// from .env.example, its secrets (strong, kept on re-runs, never printed),
// and refusing to overwrite an existing .env. CI also starts the stack from
// a .env it writes (.github/workflows/compose.yml).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const SETUP = fileURLToPath(
  new URL("../../deploy/compose/setup.sh", import.meta.url),
);
const TEMPLATE = fileURLToPath(
  new URL("../../deploy/compose/.env.example", import.meta.url),
);

let dir;
let envFile;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), "ts-setup-"));
  envFile = path.join(dir, ".env");
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

function setup(...args) {
  const result = spawnSync("bash", [SETUP, "--env-file", envFile, ...args], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, SETUP_NONINTERACTIVE: "1" },
  });
  return { code: result.status, stdout: result.stdout, stderr: result.stderr };
}

/** The uncommented settings of the written .env. */
function settings() {
  const values = {};
  for (const line of fs.readFileSync(envFile, "utf8").split("\n")) {
    const match = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(line);
    if (match) values[match[1]] = match[2];
  }
  return values;
}

describe("setup.sh --non-interactive", () => {
  it("writes .env from .env.example with random secrets, readable only by its owner", () => {
    const result = setup("--domain", "play.example.org");
    expect(result.stderr).toBe("");
    expect(result.code).toBe(0);
    const env = settings();
    expect(env).toEqual({
      SITE_DOMAIN: "play.example.org",
      POSTGRES_PASSWORD: expect.stringMatching(/^[0-9a-f]{48}$/),
      METRICS_TOKEN: expect.stringMatching(/^[0-9a-f]{64}$/),
    });
    // .env.example's explanations are all still there
    const written = fs.readFileSync(envFile, "utf8");
    for (const line of fs.readFileSync(TEMPLATE, "utf8").split("\n")) {
      if (line.startsWith("# ")) expect(written).toContain(line);
    }
    expect(fs.statSync(envFile).mode & 0o777).toBe(0o600);
    // and no temporary file is left next to it
    expect(fs.readdirSync(dir)).toEqual([".env"]);
  });

  it("never prints a secret, and prints the DNS records and ports", () => {
    const result = setup("--domain", "play.example.org", "--voice");
    const env = settings();
    for (const key of [
      "POSTGRES_PASSWORD",
      "METRICS_TOKEN",
      "LIVEKIT_API_KEY",
      "LIVEKIT_API_SECRET",
    ]) {
      expect(result.stdout + result.stderr).not.toContain(env[key]);
    }
    expect(result.stdout).toMatch(/play\.example\.org +A /);
    expect(result.stdout).toMatch(/livekit\.play\.example\.org +A /);
    expect(result.stdout).toMatch(/turn\.play\.example\.org +AAAA /);
    expect(result.stdout).toMatch(/80\/tcp/);
    expect(result.stdout).toMatch(/7881\/tcp/);
    expect(result.stdout).toMatch(/7882\/udp/);
    expect(result.stdout).toMatch(/index\.js --check-config/);
  });

  it("with --voice, switches the LiveKit profile on with its own key and secret", () => {
    expect(setup("--domain", "play.example.org", "--voice").code).toBe(0);
    expect(settings()).toMatchObject({
      COMPOSE_PROFILES: "voice",
      LIVEKIT_API_KEY: expect.stringMatching(/^[0-9a-f]{16}$/),
      LIVEKIT_API_SECRET: expect.stringMatching(/^[0-9a-f]{64}$/),
      LIVEKIT_DOMAIN: "livekit.play.example.org",
      TURN_DOMAIN: "turn.play.example.org",
    });
  });

  it("without voice leaves no LIVEKIT_ setting on (the key alone switches voice on)", () => {
    expect(setup("--domain", "play.example.org").code).toBe(0);
    const env = settings();
    expect(
      Object.keys(env).filter((k) => /LIVEKIT|COMPOSE_PROFILES/.test(k)),
    ).toEqual([]);
  });

  it("each run makes different secrets", () => {
    setup("--domain", "a.example.org");
    const first = settings();
    fs.rmSync(envFile);
    setup("--domain", "a.example.org");
    expect(settings().POSTGRES_PASSWORD).not.toBe(first.POSTGRES_PASSWORD);
  });

  it("refuses to overwrite an existing .env without --force", () => {
    fs.writeFileSync(envFile, "SITE_DOMAIN=mine.example.org\n");
    const result = setup("--domain", "play.example.org");
    expect(result.code).toBe(1);
    expect(result.stderr).toMatch(/already exists: pass --force/);
    expect(fs.readFileSync(envFile, "utf8")).toBe(
      "SITE_DOMAIN=mine.example.org\n",
    );
  });

  it("is idempotent with --force: the same answers write the same file, secrets kept", () => {
    const args = [
      "--domain",
      "play.example.org",
      "--voice",
      "--email",
      "me@example.org",
    ];
    expect(setup(...args).code).toBe(0);
    const first = fs.readFileSync(envFile, "utf8");
    expect(setup(...args, "--force").code).toBe(0);
    expect(fs.readFileSync(envFile, "utf8")).toBe(first);
    // the old file is kept, privately
    expect(fs.readFileSync(`${envFile}.bak`, "utf8")).toBe(first);
    expect(fs.statSync(`${envFile}.bak`).mode & 0o777).toBe(0o600);
    expect(settings().CADDY_GLOBAL_OPTIONS).toBe("email me@example.org");
  });

  it("keeps the database password when the answers change", () => {
    setup("--domain", "play.example.org");
    const { POSTGRES_PASSWORD, METRICS_TOKEN } = settings();
    expect(
      setup("--domain", "new.example.org", "--voice", "--force").code,
    ).toBe(0);
    expect(settings()).toMatchObject({
      SITE_DOMAIN: "new.example.org",
      POSTGRES_PASSWORD,
      METRICS_TOKEN,
      COMPOSE_PROFILES: "voice",
    });
  });

  it("--set puts any other setting in place of its line, or at the end", () => {
    const result = setup(
      "--domain",
      "localhost",
      "--set",
      "HTTPS_PORT=8443",
      "--set",
      "CADDY_GLOBAL_OPTIONS=local_certs",
      "--set",
      "EXTRA_THING=a b=c",
    );
    expect(result.code).toBe(0);
    expect(settings()).toMatchObject({
      HTTPS_PORT: "8443",
      CADDY_GLOBAL_OPTIONS: "local_certs",
      EXTRA_THING: "a b=c",
    });
    const written = fs.readFileSync(envFile, "utf8");
    expect(written).not.toMatch(/^#HTTPS_PORT=/m);
    expect(written).toMatch(
      /# --- Other settings \(setup\.sh --set\) ---\nEXTRA_THING=a b=c\n$/,
    );
    // localhost needs no DNS record
    expect(result.stdout).toMatch(/localhost +\(none needed/);
  });

  it("leaves reset emails off, and keeps SMTP settings set with --set on re-runs (#331)", () => {
    expect(setup("--domain", "play.example.org").code).toBe(0);
    expect(
      Object.keys(settings()).filter((k) => /^SMTP_|^SITE_URL/.test(k)),
    ).toEqual([]);
    expect(
      setup(
        "--domain",
        "play.example.org",
        "--force",
        "--set",
        "SMTP_HOST=smtp.example.com",
        "--set",
        "SMTP_PASSWORD='p$ss #word'",
      ).code,
    ).toBe(0);
    expect(setup("--domain", "play.example.org", "--force").code).toBe(0);
    expect(settings()).toMatchObject({
      SMTP_HOST: "smtp.example.com",
      SMTP_PASSWORD: "'p$ss #word'",
    });
    // in place of .env.example's lines, not at the end
    expect(fs.readFileSync(envFile, "utf8")).not.toMatch(/Other settings/);
  });

  it("rejects bad answers with exit code 2, writing nothing", () => {
    for (const args of [
      [],
      ["--domain", "https://play.example.org"],
      ["--domain", "play.example.org/path"],
      ["--domain", "play.example.org", "--email", "not an email"],
      ["--domain", "play.example.org", "--set", "lowercase=1"],
      ["--domain", "play.example.org", "--bogus"],
      ["--domain"],
    ]) {
      const result = setup(...args);
      expect(result.code, args.join(" ")).toBe(2);
      expect(fs.existsSync(envFile)).toBe(false);
    }
  });

  it("refuses to ask questions without a terminal", () => {
    const result = spawnSync("bash", [SETUP, "--env-file", envFile], {
      encoding: "utf8",
      stdio: ["pipe", "pipe", "pipe"],
      input: "play.example.org\n",
      env: { ...process.env, SETUP_NONINTERACTIVE: "" },
    });
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/not a terminal: pass --non-interactive/);
  });
});
