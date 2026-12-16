// The Terraform plan comment and deploy summary (.github/scripts/infra-summary.mjs).
import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import {
  MARKER,
  MAX_COMMENT,
  buildApplySummary,
  buildPlanComment,
  codeBlock,
  fence,
  parseArgs,
  parsePlan,
  planBody,
  toDiff,
} from "../../.github/scripts/infra-summary.mjs";

const fixture = (name) =>
  fs.readFileSync(
    path.resolve(__dirname, "../fixtures/terraform", name),
    "utf8",
  );

const validation = {
  "play.ottawaplaysbotc.com": {
    type: "CNAME",
    name: "_a1.play.ottawaplaysbotc.com.",
    value: "_b1.xyz.acm-validations.aws.",
  },
  "play-origin.ottawaplaysbotc.com": {
    type: "CNAME",
    name: "_a2.play-origin.ottawaplaysbotc.com.",
    value: "_b2.xyz.acm-validations.aws.",
  },
};

const siteRecords = {
  "play.ottawaplaysbotc.com": {
    type: "CNAME",
    value: "d123.cloudfront.net",
    why: "the site",
  },
  "play-origin.ottawaplaysbotc.com": {
    type: "CNAME",
    value: "townsquare-production-1.ca-central-1.elb.amazonaws.com",
    why: "origin",
  },
};

/** A plan creating `count` resources, each with many attributes. */
function hugePlan(count) {
  const resources = Array.from(
    { length: count },
    (_, i) => `  # aws_ssm_parameter.p${i} will be created
  + resource "aws_ssm_parameter" "p${i}" {
      + arn   = (known after apply)
      + name  = "/townsquare/parameter-${i}"
      + type  = "String"
      + value = "${"x".repeat(80)}"
    }
`,
  );
  return `Terraform used the selected providers to generate the following execution
plan. Resource actions are indicated with the following symbols:
  + create

Terraform will perform the following actions:

${resources.join("\n")}
Plan: ${count} to add, 0 to change, 0 to destroy.
`;
}

describe("parsePlan", () => {
  it("reads the counts of a plan that creates", () => {
    const parsed = parsePlan(fixture("plan-phase1.txt"));
    expect(parsed.counts).toEqual({ add: 2, change: 0, destroy: 0, import: 0 });
    expect(parsed.noChanges).toBe(false);
    expect(parsed.destroy).toEqual([]);
    expect(parsed.replace).toEqual([]);
  });

  it("lists destroyed and replaced addresses, keys and all", () => {
    const parsed = parsePlan(fixture("plan-destroy.txt"));
    expect(parsed.counts).toEqual({ add: 1, change: 1, destroy: 3, import: 0 });
    expect(parsed.destroy).toEqual([
      "aws_cloudwatch_log_group.old",
      'module.site[0].aws_subnet.public["ca-central-1a"]',
    ]);
    expect(parsed.replace).toEqual(["module.site[0].aws_db_instance.main"]);
  });

  it("recognises a plan with no changes", () => {
    const parsed = parsePlan(fixture("plan-no-changes.txt"));
    expect(parsed.noChanges).toBe(true);
    expect(parsed.counts).toEqual({ add: 0, change: 0, destroy: 0, import: 0 });
  });

  it("reads imports, and ignores colour codes", () => {
    const parsed = parsePlan(
      "\u001b[1mPlan:\u001b[0m 0 to add, 0 to change, 0 to destroy, 2 to import.",
    );
    expect(parsed.counts.import).toBe(2);
  });

  it("treats output-only changes as a change", () => {
    const parsed = parsePlan(
      "Changes to Outputs:\n  + site_enabled = true\n\nYou can apply this plan to save these new output values",
    );
    expect(parsed.outputsOnly).toBe(true);
    expect(parsed.noChanges).toBe(false);
  });
});

describe("formatting helpers", () => {
  it("planBody drops the refresh noise", () => {
    const body = planBody(fixture("plan-destroy.txt"));
    expect(body.startsWith("Terraform used the selected providers")).toBe(true);
    expect(body).not.toContain("Refreshing state");
  });

  it("toDiff moves change markers to the start of the line", () => {
    expect(toDiff('  + resource "a" "b" {')).toBe('+   resource "a" "b" {');
    expect(toDiff('      - name = "x" -> null')).toBe(
      '-       name = "x" -> null',
    );
    expect(toDiff('-/+ resource "x" "y" {')).toBe('-/+ resource "x" "y" {');
    expect(toDiff("  # a comment")).toBe("  # a comment");
  });

  it("fence outgrows any backticks in the text", () => {
    expect(fence("plain")).toBe("```");
    expect(fence("a ```` b")).toBe("`````");
  });

  it("codeBlock cuts a long block at a line and links to the run", () => {
    const text = Array.from({ length: 1000 }, (_, i) => `line ${i}`).join("\n");
    const block = codeBlock("Full plan", text, {
      budget: 2000,
      runUrl: "https://github.com/run/1",
    });
    expect(block.length).toBeLessThanOrEqual(2000);
    expect(block).toContain("**Truncated:**");
    expect(block).toContain("[workflow run](https://github.com/run/1)");
    expect(block.trimEnd().endsWith("</details>")).toBe(true);
    // whole lines only
    expect(block).toMatch(/line \d+\n```/);
  });
});

describe("buildPlanComment", () => {
  it("summarises phase 1, with the records to come", () => {
    const body = buildPlanComment({
      planText: fixture("plan-phase1.txt"),
      outputs: {
        site_enabled: false,
        dns_automated: false,
        acm_validation_records: null,
      },
      runUrl: "https://github.com/run/1",
      sha: "0123456789abcdef",
    });
    expect(body.startsWith(MARKER)).toBe(true);
    expect(body).toContain("**2** to add");
    expect(body).toContain("will be known after the apply");
    expect(body).toContain("<details><summary>Full plan</summary>");
    expect(body).toContain("```diff");
    expect(body).toContain("Commit 0123456");
    expect(body).not.toContain("CAUTION");
  });

  it("highlights destroys and replacements", () => {
    const body = buildPlanComment({ planText: fixture("plan-destroy.txt") });
    expect(body).toContain("[!CAUTION]");
    expect(body).toContain("⚠️ **3** to destroy");
    expect(body).toContain("**Destroyed:**");
    expect(body).toContain(
      '- `module.site[0].aws_subnet.public["ca-central-1a"]`',
    );
    expect(body).toContain("**Replaced**");
    expect(body).toContain("- `module.site[0].aws_db_instance.main`");
  });

  it("shows the validation records once known, and warns before phase 2 if not issued", () => {
    const body = buildPlanComment({
      planText: fixture("plan-no-changes.txt"),
      outputs: {
        site_enabled: true,
        dns_automated: false,
        acm_validation_records: validation,
        certificate_status: {
          "play.ottawaplaysbotc.com": "ISSUED",
          "play-origin.ottawaplaysbotc.com": "PENDING_VALIDATION",
        },
        dns_records: null,
      },
    });
    expect(body).toContain("**No changes.**");
    expect(body).toContain("`_a1.play.ottawaplaysbotc.com.`");
    expect(body).toContain("`_b2.xyz.acm-validations.aws.`");
    expect(body).toContain("[!WARNING]");
    expect(body).toContain(
      "`play-origin.ottawaplaysbotc.com` is not issued yet",
    );
  });

  it("leaves out records whose values aren't known yet", () => {
    const body = buildPlanComment({
      planText: fixture("plan-phase1.txt"),
      outputs: {
        site_enabled: false,
        acm_validation_records: {
          "play.ottawaplaysbotc.com": {},
          "play-origin.ottawaplaysbotc.com": { type: "CNAME" },
        },
      },
    });
    expect(body).toContain("will be known after the apply");
    expect(body).not.toContain("| Type | Name | Value |");
  });

  it("says when Cloudflare manages the records", () => {
    const body = buildPlanComment({
      planText: fixture("plan-no-changes.txt"),
      outputs: {
        site_enabled: true,
        dns_automated: true,
        acm_validation_records: validation,
        certificate_status: {},
        dns_records: siteRecords,
      },
    });
    expect(body).toContain("Terraform manages these records in Cloudflare");
    expect(body).toContain("`d123.cloudfront.net`");
    expect(body).not.toContain("[!WARNING]");
  });

  it("puts a failure's error in the comment, and no plan", () => {
    const body = buildPlanComment({
      failedStage: "plan",
      errorText: fixture("plan-error.txt"),
    });
    expect(body).toContain("❌ **`terraform plan` failed.**");
    expect(body).toContain("Reference to undeclared resource");
    expect(body).not.toContain("Full plan");
  });

  it("tells how to fix formatting", () => {
    const body = buildPlanComment({
      failedStage: "fmt",
      errorText: "main.tf\n--- old/main.tf\n+++ new/main.tf",
    });
    expect(body).toContain("terraform fmt -recursive infra");
  });

  it("keeps the end of a long error, where Terraform prints it", () => {
    const noise = "refreshing...\n".repeat(2000);
    const body = buildPlanComment({
      failedStage: "plan",
      errorText: `${noise}Error: the real problem`,
    });
    expect(body).toContain("Error: the real problem");
    expect(body).toContain("the end of the output");
    expect(body.length).toBeLessThan(10000);
  });

  it("fits a huge plan under GitHub's comment limit", () => {
    const planText = hugePlan(2000);
    expect(planText.length).toBeGreaterThan(300000);
    const body = buildPlanComment({
      planText,
      outputs: { site_enabled: true, acm_validation_records: validation },
      runUrl: "https://github.com/run/9",
    });
    expect(body.length).toBeLessThanOrEqual(MAX_COMMENT);
    expect(body.length).toBeLessThan(65536);
    expect(body).toContain("**2000** to add");
    expect(body).toContain("**Truncated:**");
    expect(body).toContain("[workflow run](https://github.com/run/9)");
    // the block is closed, and the footer survives
    expect(body.match(/<details>/g)).toHaveLength(1);
    expect(body.match(/<\/details>/g)).toHaveLength(1);
    const fences = body.match(/^```/gm);
    expect(fences.length % 2).toBe(0);
  });

  it("does not cut a plan that fits", () => {
    const body = buildPlanComment({ planText: hugePlan(5) });
    expect(body).not.toContain("Truncated");
    expect(body).toContain("aws_ssm_parameter.p4");
  });
});

describe("buildApplySummary", () => {
  it("makes phase 1's validation records the next step", () => {
    const md = buildApplySummary({
      planText: fixture("plan-phase1.txt"),
      outputs: {
        site_enabled: false,
        dns_automated: false,
        acm_validation_records: validation,
        certificate_status: {
          "play.ottawaplaysbotc.com": "PENDING_VALIDATION",
          "play-origin.ottawaplaysbotc.com": "PENDING_VALIDATION",
        },
        dns_records: null,
      },
    });
    expect(md).toContain("## 👉 Action needed: add these DNS records");
    expect(md).toContain("`_a2.play-origin.ottawaplaysbotc.com.`");
    expect(md).toContain("site_enabled = true");
    expect(md).toContain("Phase 1");
  });

  it("lists the site's CNAMEs after phase 2", () => {
    const md = buildApplySummary({
      planText: fixture("plan-destroy.txt"),
      outputs: {
        site_enabled: true,
        dns_automated: false,
        acm_validation_records: validation,
        certificate_status: {},
        dns_records: siteRecords,
      },
    });
    expect(md).toContain("## 👉 Add the site's DNS records");
    expect(md).toContain(
      "`townsquare-production-1.ca-central-1.elb.amazonaws.com`",
    );
    expect(md).not.toContain("Action needed");
  });

  it("reports a failed apply", () => {
    const md = buildApplySummary({
      failedStage: "apply",
      errorText: "Error: waiting for ACM Certificate validation: timeout",
    });
    expect(md).toContain("`terraform apply` failed");
    expect(md).toContain("timeout");
  });
});

describe("parseArgs", () => {
  it("reads the mode and options", () => {
    expect(
      parseArgs(["plan", "--plan", "p.txt", "--failed-stage", "init"]),
    ).toEqual({
      mode: "plan",
      options: { plan: "p.txt", "failed-stage": "init" },
    });
  });
});
