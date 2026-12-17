// scripts/changelog-release.mjs: folds changes/*.md into CHANGELOG.md.
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  release,
  sortFragments,
  toBullet,
  insertUnreleased,
} from "../../../scripts/changelog-release.mjs";

function repo(changelog, fragments) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "changelog-"));
  fs.mkdirSync(path.join(root, "changes"));
  fs.writeFileSync(path.join(root, "CHANGELOG.md"), changelog);
  for (const [name, text] of Object.entries(fragments)) {
    fs.writeFileSync(path.join(root, "changes", name), text);
  }
  return root;
}

describe("changelog release", () => {
  it("sorts newest first, unnumbered last", () => {
    expect(
      sortFragments(["9-a.md", "120-b.md", "notes.md", "120-a.md", "30-c.md"]),
    ).toEqual(["120-a.md", "120-b.md", "30-c.md", "9-a.md", "notes.md"]);
  });

  it("makes a bullet of a fragment and rejects an empty one", () => {
    expect(toBullet("  Fixed it (#1)\n")).toBe("- Fixed it (#1)");
    expect(toBullet("- Already (#2)\n")).toBe("- Already (#2)");
    expect(() => toBullet("  \n", "1-x.md")).toThrow(/1-x.md/);
  });

  it("adds a section when there is none", () => {
    expect(
      insertUnreleased("# Release Notes\n\n### 1.0\n- old\n", ["- new"]),
    ).toBe("# Release Notes\n\n### Unreleased\n- new\n\n### 1.0\n- old\n");
  });

  it("puts fragments above the existing Unreleased entries and deletes them", () => {
    const root = repo(
      "# Release Notes\n\n### Unreleased\n- existing (#1)\n- older (#0)\n\n### v1\n- x\n",
      {
        "5-first.md": "- five (#5)\n",
        "7-second.md": "seven (#7)\n",
        "README.md": "# not a fragment\n",
      },
    );
    expect(release(root)).toEqual(["7-second.md", "5-first.md"]);
    expect(fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8")).toBe(
      "# Release Notes\n\n### Unreleased\n- seven (#7)\n- five (#5)\n- existing (#1)\n- older (#0)\n\n### v1\n- x\n",
    );
    expect(fs.readdirSync(path.join(root, "changes"))).toEqual(["README.md"]);
  });

  it("does nothing without fragments", () => {
    const root = repo("# Release Notes\n\n### Unreleased\n- a\n", {});
    expect(release(root)).toEqual([]);
    expect(fs.readFileSync(path.join(root, "CHANGELOG.md"), "utf8")).toBe(
      "# Release Notes\n\n### Unreleased\n- a\n",
    );
  });
});
