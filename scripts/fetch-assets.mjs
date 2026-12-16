#!/usr/bin/env node
// Fetches the third-party character icons pinned in assets.lock.json.
//   node scripts/fetch-assets.mjs           download if the stamp is stale/missing
//   node scripts/fetch-assets.mjs --force   always re-download
//   node scripts/fetch-assets.mjs --update  bump the lock to the latest commits
import { execFileSync } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const lockFile = join(root, "assets.lock.json");
const stampFile = join(root, "src/assets/icons/.lock");
const args = process.argv.slice(2);

const git = (cwd, ...a) =>
  execFileSync("git", a, { cwd, stdio: ["ignore", "pipe", "inherit"] })
    .toString()
    .trim();

const readLock = () => JSON.parse(readFileSync(lockFile, "utf8"));

function update() {
  const lock = readLock();
  for (const s of lock.sources) {
    const out = git(root, "ls-remote", s.repo, "HEAD");
    const sha = out.split(/\s+/)[0];
    if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error(`No HEAD for ${s.repo}`);
    console.log(`${s.name}: ${s.sha.slice(0, 8)} -> ${sha.slice(0, 8)}`);
    s.sha = sha;
  }
  writeFileSync(lockFile, JSON.stringify(lock, null, 2) + "\n");
}

function fetchSource(s, tmp) {
  const dir = join(tmp, s.name);
  mkdirSync(dir, { recursive: true });
  git(dir, "init", "--quiet");
  git(dir, "fetch", "--quiet", "--depth", "1", s.repo, s.sha);
  git(dir, "-c", "advice.detachedHead=false", "checkout", "--quiet", "FETCH_HEAD");
  const src = join(dir, s.from);
  if (!existsSync(src)) throw new Error(`${s.repo}@${s.sha}: ${s.from} missing`);
  const dest = join(root, s.to);
  rmSync(dest, { recursive: true, force: true });
  mkdirSync(dirname(dest), { recursive: true });
  cpSync(src, dest, { recursive: true });
}

function fetchAll() {
  const lock = readLock();
  const stamp = lock.sources.map((s) => `${s.name} ${s.sha}`).join("\n") + "\n";
  const current = existsSync(stampFile) ? readFileSync(stampFile, "utf8") : "";
  const present = lock.sources.every((s) => existsSync(join(root, s.to)));
  if (!args.includes("--force") && present && current === stamp) {
    console.log("Icons up to date (match assets.lock.json), skipping download");
    return;
  }
  const tmp = mkdtempSync(join(tmpdir(), "townsquare-assets-"));
  try {
    rmSync(stampFile, { force: true });
    for (const s of lock.sources) {
      console.log(`Fetching ${s.name} icons @ ${s.sha.slice(0, 8)}`);
      fetchSource(s, tmp);
    }
    mkdirSync(dirname(stampFile), { recursive: true });
    writeFileSync(stampFile, stamp);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (args.includes("--update")) update();
else fetchAll();
