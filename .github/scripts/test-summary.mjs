#!/usr/bin/env node
/**
 * Build a Markdown test summary for a PR comment / job summary.
 *
 * Usage: node .github/scripts/test-summary.mjs <reportsDir>
 *        node .github/scripts/test-summary.mjs --check <reportsDir>
 *          exits 1 if the reports show a failed test or unhandled error,
 *          even if a job's exit code was lost
 *
 * Reads (all optional, missing files are reported as "no results"):
 *   <reportsDir>/vitest.json               Vitest JSON reporter output
 *   <reportsDir>/vitest.log                Vitest console output. The JSON report
 *                                          omits unhandled errors (it says
 *                                          success even when Vitest exits 1),
 *                                          so they are read from here.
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

const readText = (path) =>
  existsSync(path) ? readFileSync(path, "utf8") : null;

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

const stripAnsi = (text) => text.replace(/\u001b\[[0-9;]*m/g, "");

/**
 * Find the "Unhandled Errors" section of Vitest's console output.
 * Returns { count, errors: [first line of each error] }, or null when there
 * are none.
 */
export function summarizeUnhandled(log) {
  if (!log) return null;
  const text = stripAnsi(log);
  const lines = text.split("\n");
  const start = lines.findIndex((l) => /Unhandled Errors/.test(l));
  if (start === -1) return null;
  const errors = [];
  for (let i = start + 1; i < lines.length; i++) {
    if (!/⎯+\s*Unhandled (Rejection|Error|Source Error)\s*⎯+/.test(lines[i]))
      continue;
    const first = lines.slice(i + 1).find((l) => l.trim());
    errors.push(first?.trim().slice(0, 200) || "(no message)");
  }
  const caught = text.match(/caught (\d+) unhandled error/);
  const count = caught ? Number(caught[1]) : errors.length || 1;
  return { count, errors };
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

/**
 * What the reports themselves say failed, whatever the jobs' exit codes:
 * a list of reasons, empty when nothing did.
 */
export function reportFailures({ vitest, playwright, unhandled }) {
  const reasons = [];
  if (vitest?.numFailedTests > 0)
    reasons.push(`Vitest: ${vitest.numFailedTests} failed tests`);
  if (vitest?.numFailedTestSuites > 0)
    reasons.push(`Vitest: ${vitest.numFailedTestSuites} failed test files`);
  if (unhandled) reasons.push(`Vitest: ${unhandled.count} unhandled errors`);
  const p = summarizePlaywright(playwright);
  if (p && (p.failed > 0 || p.failures.length > 0))
    reasons.push(
      `Playwright: ${Math.max(p.failed, p.failures.length)} failed tests`,
    );
  return reasons;
}

// istanbul writes pct: "Unknown" when a metric has nothing to measure
const pct = (metric) =>
  typeof metric?.pct === "number" ? `${Math.round(metric.pct)}%` : "–";

export function buildSummary({
  vitest,
  coverage,
  playwright,
  unhandled,
  results = {},
  runUrl,
  sha,
}) {
  const v = summarizeVitest(vitest);
  const p = summarizePlaywright(playwright);
  const jobs = [results.lint, results.unit, results.e2e].filter(Boolean);
  // Vitest exits 1 on unhandled errors even when every test passed.
  const unitResult =
    unhandled && results.unit === "success" ? "failure" : results.unit;
  const ok =
    jobs.length > 0 &&
    jobs.every((r) => r === "success") &&
    unitResult !== "failure" &&
    !unhandled;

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
      ? `| Unit, data & server (Vitest) | ${icon(unitResult)} ${v.passed} passed` +
          `${v.failed ? `, **${v.failed} failed**` : ""}` +
          `${unhandled ? `, **${unhandled.count} unhandled error${unhandled.count > 1 ? "s" : ""}**` : ""}` +
          `${v.skipped ? `, ${v.skipped} skipped` : ""} | ${seconds(v.durationMs)} |`
      : `| Unit, data & server (Vitest) | ${icon(unitResult)} no results | |`,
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

  if (unhandled) {
    lines.push(
      "",
      `### ❌ Unhandled errors (${unhandled.count})`,
      "",
      "Vitest failed the run although the tests passed, because something threw outside a test (often after the test finished):",
      "",
      ...unhandled.errors.map((e) => `- \`${e.replace(/`/g, "'")}\``),
    );
  } else if (results.unit === "failure" && !v?.failures.length) {
    lines.push(
      "",
      "### ❌ The unit job failed",
      "",
      "No failing test was reported. Check the workflow run for the cause.",
    );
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
  const args = process.argv.slice(2);
  const check = args.includes("--check");
  const dir = args.find((a) => a !== "--check") || "reports";
  const reports = {
    vitest: readJson(join(dir, "vitest.json")),
    playwright: readJson(join(dir, "playwright.json")),
    unhandled: summarizeUnhandled(readText(join(dir, "vitest.log"))),
  };
  if (check) {
    const reasons = reportFailures(reports);
    for (const r of reasons) console.error(`::error::${r}`);
    process.exit(reasons.length ? 1 : 0);
  }
  process.stdout.write(
    buildSummary({
      ...reports,
      coverage: readJson(join(dir, "coverage-summary.json")),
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
