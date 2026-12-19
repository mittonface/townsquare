// The CSP in infra/site/cdn.tf allows index.html's inline scripts by hash.
// cdn.tf has no hash written down: Terraform computes them from the repo's
// index.html with the regexall() it declares there. These tests run that same
// extraction on index.html and on the built dist/index.html (what is actually
// deployed, when it exists) and check that every inline script is covered, so
// an edit that the CSP would not allow fails here instead of blocking it in
// production. (The deployed CSP itself is checked by the smoke
// tests, tests/smoke.)
import { describe, it, expect } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { JSDOM } from "jsdom";

const root = path.resolve(__dirname, "../..");
const cdn = fs.readFileSync(path.join(root, "infra/site/cdn.tf"), "utf8");

/** Terraform's base64sha256(): base64 of the SHA-256 of the UTF-8 text. */
function hash(text) {
  return `'sha256-${crypto.createHash("sha256").update(text).digest("base64")}'`;
}

// for script in regexall("(?s)<script>(.*?)</script>", file("${path.module}/../../index.html"))
const declaration = cdn.match(
  /for script in regexall\("(\(\?s\))?([^"]+)", file\("\$\{path\.module\}\/([^"]+)"\)\)/,
);

/** The hashes cdn.tf computes for an HTML file's inline scripts. */
function terraformHashes(html) {
  const [, dotAll, pattern] = declaration;
  const regex = new RegExp(pattern, dotAll ? "gs" : "g");
  return [...html.matchAll(regex)].map((m) => hash(m[1]));
}

/** Every inline script in the page, whatever its attributes. */
function inlineScripts(html) {
  const { document } = new JSDOM(html).window;
  return [...document.querySelectorAll("script")]
    .filter((script) => !script.hasAttribute("src"))
    .map((script) => ({
      attributes: [...script.attributes]
        .map((a) => (a.value ? `${a.name}="${a.value}"` : a.name))
        .join(" "),
      body: script.textContent,
    }));
}

describe("inlineScripts", () => {
  it("finds scripts whatever the tag case, and skips external ones", () => {
    const found = inlineScripts(
      '<SCRIPT>a()</SCRIPT><script src="x.js"></script><script type="module">b()</script>',
    );
    expect(found).toEqual([
      { attributes: "", body: "a()" },
      { attributes: 'type="module"', body: "b()" },
    ]);
  });
});

describe("the CSP in infra/site/cdn.tf", () => {
  it("hashes the inline scripts of index.html, and allows them in script-src", () => {
    expect(
      declaration,
      "cdn.tf's inline_script_hashes declaration",
    ).toBeTruthy();
    expect(declaration[3]).toBe("../../index.html");
    expect(cdn).toMatch(
      /"script-src 'self' 'wasm-unsafe-eval'"\], local\.inline_script_hashes\)/,
    );
  });

  it("lets the page compile WebAssembly (RNNoise, #304), but never eval", () => {
    const scriptSrc = cdn.match(/"(script-src [^"]*)"/)[1];
    expect(scriptSrc.split(" ")).toContain("'wasm-unsafe-eval'");
    expect(scriptSrc.split(" ")).not.toContain("'unsafe-eval'");
    // the worklet is a file on this origin: no blob: or data: scripts
    expect(scriptSrc).not.toMatch(/blob:|data:/);
    expect(cdn).toMatch(/"worker-src 'self'"/);
  });

  // dist/ exists after `npm run build`
  it.skipIf(!fs.existsSync(path.join(root, "dist/assets")))(
    "the build serves RNNoise's worklet and WebAssembly as files of their own, outside the main bundle",
    () => {
      const assets = fs.readdirSync(path.join(root, "dist/assets"));
      const worklet = assets.filter((f) => /^workletProcessor-.*\.js$/.test(f));
      expect(
        worklet,
        "the RNNoise worklet, under script-src 'self'",
      ).toHaveLength(1);
      expect(
        assets.filter((f) => /^rnnoise(_simd)?-.*\.wasm$/.test(f)),
      ).toHaveLength(2);
      const html = fs.readFileSync(path.join(root, "dist/index.html"), "utf8");
      const entry = html.match(/src="\/assets\/(index-[^"]+\.js)"/)[1];
      const main = fs.readFileSync(
        path.join(root, "dist/assets", entry),
        "utf8",
      );
      expect(main).not.toContain("rnnoise_process_frame");
      expect(main).not.toContain("RnnoiseWorkletNode");
    },
  );

  const pages = [
    ["index.html", path.join(root, "index.html")],
    ["the built dist/index.html", path.join(root, "dist/index.html")],
  ];
  for (const [name, file] of pages) {
    // dist/ exists after `npm run build`; the deploy workflow runs this then
    it.skipIf(!fs.existsSync(file))(
      `allows every inline script in ${name}`,
      () => {
        const html = fs.readFileSync(file, "utf8");
        const scripts = inlineScripts(html);
        // a <script type=...> or similar is not matched by cdn.tf's regex, so
        // it would be blocked
        for (const { attributes } of scripts) {
          expect(attributes, "inline <script> with attributes").toBe("");
        }
        const allowed = new Set(
          terraformHashes(
            fs.readFileSync(path.join(root, "index.html"), "utf8"),
          ),
        );
        for (const { body } of scripts) {
          expect(
            allowed.has(hash(body)),
            `an inline script in ${name} (sha256 ${hash(body)}) is not allowed by the CSP: ` +
              "the build must leave inline scripts unchanged, and infra/ must be re-applied after editing one",
          ).toBe(true);
        }
        expect(scripts).toHaveLength(allowed.size);
      },
    );
  }
});
