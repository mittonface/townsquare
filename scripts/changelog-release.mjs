#!/usr/bin/env node
// Folds the changelog fragments in changes/ into CHANGELOG.md (changes/README.md).
//   node scripts/changelog-release.mjs      (npm run changelog:release)
// Each changes/<number>-<slug>.md holds one bullet. They are added at the top
// of "### Unreleased", newest first (highest number first, then by file name;
// files without a number last), and the fragment files are deleted.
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

/** Fold the fragments under root; returns the file names folded. */
export function release(root) {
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
  writeFileSync(file, insertUnreleased(readFileSync(file, "utf8"), bullets));
  for (const n of sorted) unlinkSync(path.join(dir, n));
  return sorted;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = path.resolve(path.dirname(process.argv[1]), "..");
  const done = release(root);
  console.log(
    done.length
      ? `Moved ${done.length} fragment(s) into CHANGELOG.md:\n${done.map((n) => `  ${n}`).join("\n")}`
      : "No fragments in changes/: nothing to do.",
  );
}
