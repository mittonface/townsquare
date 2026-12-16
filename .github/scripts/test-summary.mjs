#!/usr/bin/env node
/**
 * Build a Markdown test summary for a PR comment / job summary.
 *
 * Usage: node .github/scripts/test-summary.mjs <reportsDir>
 *
 * Reads (all optional, missing files are reported as "no results"):
 *   <reportsDir>/vitest.json               Vitest JSON reporter output
 *   <reportsDir>/coverage-summary.json     Istanbul json-summary output
 *   <reportsDir>/playwright.json           Playwright JSON reporter output
 * Env: LINT_RESULT, UNIT_RESULT, E2E_RESULT (GitHub job results),
 *      RUN_URL, SHA.
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";

export const MARKER = "<!-- townsquare-test-summary -->";
const KNOWN_BUG = /\[known bug (#\d+)\]/;
const MAX_LISTED = 15;

const readJson = (path) => {
  if (!existsSync(path)) return null;
  try {
    return JSON.parse(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
};

const icon = (result) =>
  ({ success: "✅", failure: "❌", cancelled: "⚪", skipped: "⚪" })[result] ||
  "❔";

const seconds = (ms) => `${(ms / 1000).toFixed(1)}s`;

const firstLine = (text = "") =>
  text
    .replace(/\u001b\[[0-9;]*m/g, "")
    .split("\n")
    .find((l) => l.trim())
    ?.trim()
    .slice(0, 200) || "";

export function summarizeVitest(report) {
  if (!report) return null;
  const tests = report.testResults.flatMap((file) =>
    file.assertionResults.map((t) => ({ ...t, file: file.name })),
  );
  const failed = tests.filter((t) => t.status === "failed");
  const knownBugs = tests.filter(
    (t) => t.status === "passed" && KNOWN_BUG.test(t.fullName),
  );
  // An it.fails test that starts passing is reported as a failure:
  // that means the bug it documents has probably been fixed.
  const fixedBugs = failed.filter((t) => KNOWN_BUG.test(t.fullName));
  const durationMs = Math.max(
    0,
    ...report.testResults.map((f) => (f.endTime || 0) - report.startTime),
  );
  return {
    total: report.numTotalTests,
    passed: report.numPassedTests,
    failed: report.numFailedTests,
    skipped: report.numPendingTests + (report.numTodoTests || 0),
    durationMs,
    failures: failed.filter((t) => !KNOWN_BUG.test(t.fullName)),
    knownBugs,
    fixedBugs,
  };
}

export function summarizePlaywright(report) {
  if (!report) return null;
  const failures = [];
  const walk = (suite, path) => {
    for (const spec of suite.specs || []) {
      if (!spec.ok) {
        const result = spec.tests?.[0]?.results?.at(-1);
        failures.push({
          fullName: [...path, spec.title].filter(Boolean).join(" › "),
          message: result?.error?.message || "",
        });
      }
    }
    for (const child of suite.suites || []) walk(child, [...path, child.title]);
  };
  for (const suite of report.suites || []) walk(suite, []);
  const s = report.stats || {};
  return {
    passed: s.expected || 0,
    failed: s.unexpected || 0,
    flaky: s.flaky || 0,
    skipped: s.skipped || 0,
    durationMs: s.duration || 0,
    failures,
  };
}

// istanbul writes pct: "Unknown" when a metric has nothing to measure
const pct = (metric) =>
  typeof metric?.pct === "number" ? `${Math.round(metric.pct)}%` : "–";

export function buildSummary({
  vitest,
  coverage,
  playwright,
  results = {},
  runUrl,
  sha,
}) {
  const v = summarizeVitest(vitest);
  const p = summarizePlaywright(playwright);
  const jobs = [results.lint, results.unit, results.e2e].filter(Boolean);
  const ok = jobs.length > 0 && jobs.every((r) => r === "success");

  const lines = [MARKER];
  lines.push(
    `## ${ok ? "✅" : "❌"} Test summary${ok ? "" : ": needs attention"}`,
    "",
    "| Check | Result | Details |",
    "| --- | --- | --- |",
  );
  lines.push(`| Lint | ${icon(results.lint)} ${results.lint || "not run"} | |`);
  lines.push(
    v
      ? `| Unit, data & server (Vitest) | ${icon(results.unit)} ${v.passed} passed` +
          `${v.failed ? `, **${v.failed} failed**` : ""}` +
          `${v.skipped ? `, ${v.skipped} skipped` : ""} | ${seconds(v.durationMs)} |`
      : `| Unit, data & server (Vitest) | ${icon(results.unit)} no results | |`,
  );
  lines.push(
    p
      ? `| End-to-end (Playwright) | ${icon(results.e2e)} ${p.passed} passed` +
          `${p.failed ? `, **${p.failed} failed**` : ""}` +
          `${p.flaky ? `, ${p.flaky} flaky` : ""}` +
          `${p.skipped ? `, ${p.skipped} skipped` : ""} | ${seconds(p.durationMs)} |`
      : `| End-to-end (Playwright) | ${icon(results.e2e)} no results | |`,
  );
  if (coverage?.total) {
    const t = coverage.total;
    lines.push(
      `| Coverage | lines ${pct(t.lines)} · branches ${pct(t.branches)} · functions ${pct(t.functions)} | |`,
    );
  }

  const failures = [
    ...(v?.failures || []).map((f) => ({ ...f, kind: "Vitest" })),
    ...(p?.failures || []).map((f) => ({ ...f, kind: "Playwright" })),
  ];
  if (failures.length) {
    lines.push("", `### ❌ Failing tests (${failures.length})`, "");
    for (const f of failures.slice(0, MAX_LISTED)) {
      const msg = firstLine(f.message || f.failureMessages?.[0]);
      lines.push(
        `- **${f.kind}:** ${f.fullName}${msg ? `<br>\`${msg.replace(/`/g, "'")}\`` : ""}`,
      );
    }
    if (failures.length > MAX_LISTED) {
      lines.push(`- …and ${failures.length - MAX_LISTED} more`);
    }
  }

  if (v?.fixedBugs.length) {
    const issues = [
      ...new Set(v.fixedBugs.map((t) => t.fullName.match(KNOWN_BUG)[1])),
    ];
    lines.push(
      "",
      `### 🎉 Known bug${issues.length > 1 ? "s" : ""} possibly fixed: ${issues.join(", ")}`,
      "",
      "These tests were expected to fail but now pass. If the fix is intended, change `it.fails` to `it` and remove the `[known bug #N]` tag:",
      "",
      ...v.fixedBugs.map((t) => `- ${t.fullName}`),
    );
  }

  if (v?.knownBugs.length) {
    const byIssue = new Map();
    for (const t of v.knownBugs) {
      const issue = t.fullName.match(KNOWN_BUG)[1];
      byIssue.set(issue, (byIssue.get(issue) || 0) + 1);
    }
    const list = [...byIssue]
      .sort(([a], [b]) => Number(a.slice(1)) - Number(b.slice(1)))
      .map(([issue, n]) => `${issue} (${n})`)
      .join(", ");
    lines.push(
      "",
      `<details><summary>🐛 ${v.knownBugs.length} known-bug tests still failing as expected: ${list}</summary>`,
      "",
      ...v.knownBugs.map((t) => `- ${t.fullName}`),
      "",
      "</details>",
    );
  }

  const footer = [
    sha && `Commit ${sha.slice(0, 7)}`,
    runUrl && `[workflow run](${runUrl})`,
  ].filter(Boolean);
  if (footer.length) lines.push("", `<sub>${footer.join(" · ")}</sub>`);
  return lines.join("\n") + "\n";
}

// CLI entry point
// (compare real, URL-encoded paths so spaces and symlinks don't break this)
const isMain =
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
if (isMain) {
  const dir = process.argv[2] || "reports";
  process.stdout.write(
    buildSummary({
      vitest: readJson(join(dir, "vitest.json")),
      coverage: readJson(join(dir, "coverage-summary.json")),
      playwright: readJson(join(dir, "playwright.json")),
      results: {
        lint: process.env.LINT_RESULT,
        unit: process.env.UNIT_RESULT,
        e2e: process.env.E2E_RESULT,
      },
      runUrl: process.env.RUN_URL,
      sha: process.env.SHA,
    }),
  );
}
