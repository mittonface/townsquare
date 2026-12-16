import { describe, it, expect } from "vitest";
import {
  buildSummary,
  summarizeUnhandled,
} from "../../../.github/scripts/test-summary.mjs";

const vitest = {
  numTotalTests: 2,
  numPassedTests: 2,
  numFailedTests: 0,
  numPendingTests: 0,
  startTime: 0,
  testResults: [
    {
      name: "a.test.js",
      endTime: 1000,
      assertionResults: [
        { status: "passed", fullName: "a one" },
        { status: "passed", fullName: "a two" },
      ],
    },
  ],
};

const log = `
 ✓ tests/unit/components/townSquare.test.js (43 tests) 2311ms
\u001b[31m⎯⎯⎯⎯⎯⎯\u001b[39m Unhandled Errors \u001b[31m⎯⎯⎯⎯⎯⎯\u001b[39m
Vitest caught 1 unhandled error during the test run.

\u001b[31m⎯⎯⎯⎯\u001b[39m Unhandled Rejection \u001b[31m⎯⎯⎯⎯⎯\u001b[39m
\u001b[31mReferenceError\u001b[39m: window is not defined
 ❯ Proxy.zoom src/components/Player.vue:377:20

 Test Files  54 passed (54)
      Tests  1187 passed (1187)
     Errors  1 error
`;

const passing = { lint: "success", unit: "success", e2e: "success" };

describe("test summary", () => {
  it("is green when everything passed", () => {
    const md = buildSummary({ vitest, results: passing });
    expect(md).toContain("## ✅ Test summary");
    expect(md).not.toContain("Unhandled errors");
  });

  it("reads unhandled errors from the Vitest log", () => {
    expect(summarizeUnhandled(log)).toEqual({
      count: 1,
      errors: ["ReferenceError: window is not defined"],
    });
    expect(summarizeUnhandled("✓ all good\n")).toBeNull();
    expect(summarizeUnhandled(null)).toBeNull();
  });

  it("is red when all tests passed but there are unhandled errors", () => {
    const md = buildSummary({
      vitest,
      unhandled: summarizeUnhandled(log),
      results: passing,
    });
    expect(md).toContain("## ❌ Test summary");
    expect(md).not.toContain("✅ 2 passed");
    expect(md).toContain("❌ 2 passed, **1 unhandled error**");
    expect(md).toContain("ReferenceError: window is not defined");
  });

  it("is red when the unit job failed, whatever the report says", () => {
    const md = buildSummary({
      vitest,
      results: { ...passing, unit: "failure" },
    });
    expect(md).toContain("## ❌ Test summary");
    expect(md).not.toContain("✅ 2 passed");
    expect(md).toContain("The unit job failed");
  });

  it("is red when the unit job failed and left no report", () => {
    const md = buildSummary({ results: { ...passing, unit: "failure" } });
    expect(md).toContain("## ❌ Test summary");
    expect(md).toContain("| ❌ no results |");
  });
});
