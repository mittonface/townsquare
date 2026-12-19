// @vitest-environment node
// The headers the server sends with STATIC_DIR (server/securityHeaders.js,
// #323) are production's: infra/site/cdn.tf's response headers policy. cdn.tf
// cannot read the server's file, so this test reads cdn.tf and fails when
// the two drift apart.
import { describe, it, expect } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const {
  HSTS,
  contentSecurityPolicy,
  inlineScriptHashes,
  permissionsPolicy,
  securityHeaders,
} = require("../../server/securityHeaders.js");

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
const cdn = fs.readFileSync(path.join(ROOT, "infra/site/cdn.tf"), "utf8");

const DOMAIN = "play.example.com";
const LIVEKIT = "lk.example.com";

/** cdn.tf's string with its interpolations filled in (voice on or off). */
function interpolate(text, voice) {
  return text
    .replaceAll("${var.domain_name}", DOMAIN)
    .replaceAll("${var.livekit_domain_name}", LIVEKIT)
    .replace(
      /\$\{local\.livekit_enabled \? "([^"]*)" : "([^"]*)"\}/g,
      (_, on, off) => (voice ? on : off),
    );
}

/**
 * cdn.tf's Content-Security-Policy as directive -> sources, with voice on
 * (LiveKit's socket in connect-src) or off. Its join() lists one string per
 * directive, plus extra sources (LiveKit's, "https:") as strings of their
 * own, which belong to the directive before them.
 */
function terraformCsp(voice) {
  const start = cdn.indexOf("content_security_policy = join(");
  expect(start, "cdn.tf's content_security_policy").toBeGreaterThan(-1);
  const end = cdn.indexOf("\n  ])", start);
  let block = cdn.slice(start, end);
  // the LiveKit source only when voice is on
  block = block.replace(
    /local\.livekit_enabled \? \[([^\]]*)\] : \[\]/,
    (_, sources) => (voice ? sources : ""),
  );
  // drop comments, then take every string literal but the "; " separator
  const strings = [
    ...block.replace(/^\s*#.*$/gm, "").matchAll(/"((?:[^"\\]|\\.)*)"/g),
  ]
    .map(([, s]) => interpolate(s, voice))
    .filter((s) => s.trim() !== "" && s !== "; ");
  const directives = new Map();
  let current;
  for (const s of strings) {
    const [first, ...rest] = s.split(" ");
    if (/^[a-z-]+$/.test(first) && !first.endsWith(":")) {
      current = first;
      directives.set(current, rest);
    } else {
      directives.get(current).push(...s.split(" "));
    }
  }
  return directives;
}

function parseCsp(csp) {
  return new Map(
    csp.split("; ").map((directive) => {
      const [name, ...sources] = directive.split(" ");
      return [name, sources];
    }),
  );
}

describe("server/securityHeaders.js matches infra/site/cdn.tf", () => {
  for (const voice of [true, false]) {
    it(`has the same Content-Security-Policy (voice ${voice ? "on" : "off"})`, () => {
      const ours = parseCsp(
        contentSecurityPolicy({
          // cdn.tf adds index.html's hashes after the static sources
          scriptHashes: [],
          connectSources: [
            `wss://${DOMAIN}`,
            ...(voice ? [`wss://${LIVEKIT}`] : []),
          ],
          https: true,
        }),
      );
      const theirs = terraformCsp(voice);
      expect([...ours.keys()]).toEqual([...theirs.keys()]);
      for (const [name, sources] of theirs) {
        expect(ours.get(name), name).toEqual(sources);
      }
    });
  }

  it("hashes inline scripts with cdn.tf's regex", () => {
    expect(cdn).toContain(
      'regexall("(?s)<script>(.*?)</script>", file("${path.module}/../../index.html"))',
    );
    const html =
      "<script>a()</script><script type=module>b()</script><script>\nc()\n</script>";
    const sha = (t) =>
      `'sha256-${crypto.createHash("sha256").update(t).digest("base64")}'`;
    expect(inlineScriptHashes(html)).toEqual([sha("a()"), sha("\nc()\n")]);
  });

  it("has the same HSTS", () => {
    const block = cdn.match(/strict_transport_security \{([^}]*)\}/)[1];
    const maxAge = Number(
      block.match(/access_control_max_age_sec\s*=\s*(\d+)/)[1],
    );
    expect(HSTS).toBe(
      `max-age=${maxAge}${/include_subdomains\s*=\s*true/.test(block) ? "; includeSubDomains" : ""}${/preload\s*=\s*true/.test(block) ? "; preload" : ""}`,
    );
  });

  it("has the same frame options, referrer policy and nosniff", () => {
    const headers = securityHeaders({ https: true });
    expect(cdn).toMatch(/content_type_options \{/);
    expect(headers["X-Content-Type-Options"]).toBe("nosniff");
    expect(cdn).toMatch(
      new RegExp(`frame_option\\s*=\\s*"${headers["X-Frame-Options"]}"`),
    );
    expect(cdn).toMatch(
      new RegExp(`referrer_policy\\s*=\\s*"${headers["Referrer-Policy"]}"`),
    );
  });

  it("has the same custom headers (Permissions-Policy, COOP)", () => {
    const custom = Object.fromEntries(
      [
        ...cdn.matchAll(
          /items \{\s*(?:#[^\n]*\n\s*)*header\s*=\s*"([^"]+)"\s*value\s*=\s*"((?:[^"\\]|\\.|"[^"]*")*?)"\s*\n/g,
        ),
      ].map(([, name, value]) => [name, value]),
    );
    expect(Object.keys(custom).sort()).toEqual([
      "Cross-Origin-Opener-Policy",
      "Permissions-Policy",
    ]);
    for (const voice of [true, false]) {
      expect(permissionsPolicy(voice)).toBe(
        interpolate(custom["Permissions-Policy"], voice),
      );
      expect(
        securityHeaders({ https: true, voice })["Permissions-Policy"],
      ).toBe(permissionsPolicy(voice));
    }
    expect(securityHeaders({ https: true })["Cross-Origin-Opener-Policy"]).toBe(
      custom["Cross-Origin-Opener-Policy"],
    );
  });

  it("leaves HSTS and upgrade-insecure-requests out only for plain HTTP", () => {
    const http = securityHeaders({ https: false });
    expect(http["Strict-Transport-Security"]).toBeUndefined();
    expect(http["Content-Security-Policy"]).not.toContain(
      "upgrade-insecure-requests",
    );
    expect(securityHeaders({ https: true })["Strict-Transport-Security"]).toBe(
      HSTS,
    );
  });
});
