#!/usr/bin/env node
// Folds the changelog fragments in changes/ into CHANGELOG.md (changes/README.md).
//   node scripts/changelog-release.mjs      (npm run changelog:release)
//   node scripts/changelog-release.mjs 2026-12-19-0243
//   node scripts/changelog-release.mjs --notes 2026.12.19-0243
// Each changes/<number>-<slug>.md holds one bullet. They are added newest
// first (highest number first, then by file name; files without a number
// last), and the fragment files are deleted.
//
// On a release/<YYYY-MM-DD-HHMM> branch (or given that date and time) they go
// into that release's own section, "### Version YYYY.MM.DD-HHMM", at the top;
// the Release workflow (.github/workflows/release.yml) tags the release
// vYYYY.MM.DD-HHMM and makes its GitHub Release from that section (#324).
// Anywhere else they go under "### Unreleased".
//
// --notes prints a version's section (the GitHub Release's text), or fails
// if CHANGELOG.md has none.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  readdirSync,
  readFileSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HEADING = "### Unreleased";

/**
 * The version of a release branch or its date and time:
 * "release/2026-12-19-0243", "2026-12-19-0243" or "2026.12.19-0243" all give
 * "2026.12.19-0243" (its tag is v2026.12.19-0243). null for anything else.
 */
export function versionOf(name) {
  const m = /^(?:release\/|v)?(\d{4})[-.](\d{2})[-.](\d{2})-(\d{4})$/.exec(
    String(name ?? "").trim(),
  );
  return m ? `${m[1]}.${m[2]}.${m[3]}-${m[4]}` : null;
}

const versionHeading = (version) => `### Version ${version}`;

/** The bullets of a "### ..." section starting at line `at`, and its end. */
function section(lines, at) {
  let end = at + 1;
  while (end < lines.length && !lines[end].startsWith("### ")) end++;
  return { end, body: lines.slice(at + 1, end) };
}

/**
 * The changelog text with these bullets at the top of the version's section,
 * made at the top of the file if it is new. Entries still under
 * "### Unreleased" belong to this release too: they move into it.
 */
export function insertVersion(changelog, version, bullets) {
  const heading = versionHeading(version);
  const lines = changelog.split("\n");
  let moved = [];
  const unreleased = lines.findIndex((l) => l.trim() === HEADING);
  if (unreleased >= 0) {
    const { end, body } = section(lines, unreleased);
    moved = body.filter((l) => l.trim());
    lines.splice(unreleased, end - unreleased);
  }
  const block = [...bullets, ...moved];
  const at = lines.findIndex((l) => l.trim() === heading);
  if (at >= 0) {
    lines.splice(at + 1, 0, ...block);
    return lines.join("\n");
  }
  const title = lines.findIndex((l) => l.startsWith("# "));
  lines.splice(title + 1, 0, "", heading, ...block);
  return lines.join("\n");
}

/** A version's section without its heading, or null if there is none. */
export function notesFor(changelog, version) {
  const lines = changelog.split("\n");
  const at = lines.findIndex((l) => l.trim() === versionHeading(version));
  if (at < 0) return null;
  return section(lines, at).body.join("\n").trim();
}

function numberOf(name) {
  const m = /^(\d+)-/.exec(name);
  return m ? Number(m[1]) : null;
}

/** Fragment file names in release order. */
export function sortFragments(names) {
  return [...names].sort((a, b) => {
    const na = numberOf(a);
    const nb = numberOf(b);
    if (na !== nb) {
      if (na === null) return 1;
      if (nb === null) return -1;
      return nb - na;
    }
    return a < b ? -1 : a > b ? 1 : 0;
  });
}

/** One bullet from a fragment's text. */
export function toBullet(text, name = "fragment") {
  const body = text.trim();
  if (!body) throw new Error(`${name} is empty`);
  return body.startsWith("- ") ? body : `- ${body}`;
}

/** The changelog text with these bullets at the top of "### Unreleased". */
export function insertUnreleased(changelog, bullets) {
  const block = bullets.join("\n");
  const lines = changelog.split("\n");
  const at = lines.findIndex((l) => l.trim() === HEADING);
  if (at >= 0) {
    lines.splice(at + 1, 0, block);
    return lines.join("\n");
  }
  // no Unreleased section yet: add one under the title
  const title = lines.findIndex((l) => l.startsWith("# "));
  lines.splice(title + 1, 0, "", HEADING, block);
  return lines.join("\n");
}

/**
 * Fold the fragments under root, into the version's section when given one
 * (else "### Unreleased"); returns the file names folded.
 */
export function release(root, version = null) {
  const dir = path.join(root, "changes");
  const names = existsSync(dir)
    ? readdirSync(dir).filter((n) => n.endsWith(".md") && n !== "README.md")
    : [];
  if (!names.length) return [];
  const sorted = sortFragments(names);
  const bullets = sorted.map((n) =>
    toBullet(readFileSync(path.join(dir, n), "utf8"), n),
  );
  const file = path.join(root, "CHANGELOG.md");
  const text = readFileSync(file, "utf8");
  writeFileSync(
    file,
    version
      ? insertVersion(text, version, bullets)
      : insertUnreleased(text, bullets),
  );
  for (const n of sorted) unlinkSync(path.join(dir, n));
  return sorted;
}

function currentBranch(root) {
  try {
    return execFileSync("git", ["rev-parse", "--abbrev-ref", "HEAD"], {
      cwd: root,
      stdio: ["ignore", "pipe", "ignore"],
    })
      .toString()
      .trim();
  } catch {
    return "";
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(process.argv[1]), "..");
  const args = process.argv.slice(2);
  if (args[0] === "--notes") {
    const version = versionOf(args[1]);
    if (!version) {
      console.error("usage: changelog-release.mjs --notes YYYY.MM.DD-HHMM");
      process.exit(2);
    }
    const notes = notesFor(
      readFileSync(path.join(root, "CHANGELOG.md"), "utf8"),
      version,
    );
    if (notes === null) {
      console.error(`CHANGELOG.md has no "${versionHeading(version)}" section`);
      process.exit(1);
    }
    console.log(notes);
  } else {
    if (args[0] && !versionOf(args[0])) {
      console.error(
        `"${args[0]}" is not a release (YYYY-MM-DD-HHMM, as in release/2026-12-19-0243)`,
      );
      process.exit(2);
    }
    const version = versionOf(args[0] ?? currentBranch(root));
    const done = release(root, version);
    const where = version ? versionHeading(version) : HEADING;
    console.log(
      done.length
        ? `Moved ${done.length} fragment(s) under "${where}" in CHANGELOG.md:\n${done.map((n) => `  ${n}`).join("\n")}`
        : "No fragments in changes/: nothing to do.",
    );
  }
}
