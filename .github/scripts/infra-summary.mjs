#!/usr/bin/env node
/**
 * Markdown for Terraform runs: the sticky plan comment on pull requests into
 * main (.github/workflows/infra-plan.yml) and the deploy job's summary
 * (.github/workflows/deploy.yml).
 *
 * Usage:
 *   node .github/scripts/infra-summary.mjs plan  [options] > comment.md
 *   node .github/scripts/infra-summary.mjs apply [options] > summary.md
 *
 * Options (all optional):
 *   --plan <file>          `terraform plan -no-color` output
 *   --outputs <file>       outputs as {name: value} JSON, from the plan
 *                          (planned_values) or `terraform output -json`
 *   --failed-stage <name>  the step that failed (fmt, init, validate, plan,
 *                          apply); its log is shown as the error
 *   --log <file>           that step's output
 * Env: RUN_URL, SHA.
 */
import { existsSync, readFileSync, realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

export const MARKER = "<!-- townsquare-infra-plan -->";
// GitHub refuses comments over 65536 characters; leave room for the rest
export const MAX_COMMENT = 60000;
const MAX_LISTED = 25;
const MAX_ERROR = 8000;

const stripAnsi = (text) => text.replace(/\u001b\[[0-9;]*m/g, "");

/**
 * Counts, and the addresses that will be destroyed or replaced, from the
 * human-readable plan.
 */
export function parsePlan(text) {
  const plan = stripAnsi(text || "");
  const result = {
    noChanges: /No changes\.|Your infrastructure matches the configuration/.test(
      plan,
    ),
    counts: null,
    destroy: [],
    replace: [],
    outputsOnly: false,
  };
  const counts = plan.match(
    /Plan: (\d+) to add, (\d+) to change, (\d+) to destroy(?:, (\d+) to import)?/,
  );
  if (counts) {
    result.counts = {
      add: Number(counts[1]),
      change: Number(counts[2]),
      destroy: Number(counts[3]),
      import: Number(counts[4] || 0),
    };
  } else if (result.noChanges) {
    result.counts = { add: 0, change: 0, destroy: 0, import: 0 };
  }
  result.outputsOnly =
    !counts && /Changes to Outputs:/.test(plan) && !result.noChanges;
  if (result.outputsOnly) {
    result.counts = { add: 0, change: 0, destroy: 0, import: 0 };
  }
  for (const line of plan.split("\n")) {
    const m = line.match(
      /^\s*# (.+?) (will be destroyed|must be replaced|will be replaced)/,
    );
    if (!m) continue;
    (m[2] === "will be destroyed" ? result.destroy : result.replace).push(m[1]);
  }
  return result;
}

/** The plan's diff, from its first resource change to the end. */
export function planBody(text) {
  const plan = stripAnsi(text || "").replace(/\r\n/g, "\n");
  const start = plan.search(
    /^(Terraform used the selected providers|Terraform will perform|OpenTofu will perform|No changes\.|Changes to Outputs:)/m,
  );
  return (start >= 0 ? plan.slice(start) : plan).trimEnd();
}

/**
 * Move each change marker to the start of its line, so a ```diff block
 * colours additions green and removals red.
 */
export function toDiff(text) {
  return text
    .split("\n")
    .map((line) => {
      const m = line.match(/^(\s+)(-\/\+|\+\/-|[-+~]|<=)( .*)$/);
      return m ? `${m[2]}${m[1]}${m[3]}` : line;
    })
    .join("\n");
}

/** A fence longer than any run of backticks inside the text. */
export function fence(text) {
  const longest = Math.max(
    2,
    ...[...text.matchAll(/`+/g)].map((m) => m[0].length),
  );
  return "`".repeat(longest + 1);
}

/** The end of an error log (where Terraform prints the error), at most max characters. */
export function tail(text, max) {
  if (text.length <= max) return { text, truncated: false };
  const start = text.indexOf("\n", text.length - max);
  return {
    text: text.slice(start >= 0 ? start + 1 : text.length - max),
    truncated: true,
  };
}

/** Cut text at a line boundary so it fits in max characters. */
export function truncate(text, max) {
  if (text.length <= max) return { text, truncated: false };
  const cut = text.lastIndexOf("\n", max);
  return { text: text.slice(0, cut > 0 ? cut : max), truncated: true };
}

/** A collapsed code block, cut to fit within budget characters. */
export function codeBlock(summary, text, { budget, lang = "", runUrl } = {}) {
  const note = (shown, total) =>
    `\n\n> **Truncated:** showing the first ${shown.toLocaleString("en")} of ${total.toLocaleString("en")} characters. ` +
    (runUrl
      ? `The full output is in the [workflow run](${runUrl}).`
      : "The full output is in the workflow run's log.");
  const wrap = (body, truncatedNote = "") => {
    const f = fence(body);
    return `<details><summary>${summary}</summary>\n\n${f}${lang}\n${body}\n${f}${truncatedNote}\n\n</details>`;
  };
  const whole = wrap(text);
  if (!budget || whole.length <= budget) return whole;
  // room for the wrapper and the note
  const overhead = wrap("", note(text.length, text.length)).length + 20;
  const { text: cut } = truncate(text, Math.max(0, budget - overhead));
  return wrap(cut, note(cut.length, text.length));
}

const n = (count, word) => `**${count}** ${word}`;

function countsLine(parsed) {
  const c = parsed.counts;
  if (!c) return "";
  if (parsed.noChanges && !parsed.outputsOnly) {
    return "✅ **No changes.** The infrastructure matches the configuration.";
  }
  const parts = [
    n(c.add, "to add"),
    n(c.change, "to change"),
    `${c.destroy ? "⚠️ " : ""}${n(c.destroy, "to destroy")}`,
  ];
  if (c.import) parts.push(n(c.import, "to import"));
  const line = `📋 ${parts.join(" · ")}`;
  return parsed.outputsOnly ? `${line} (outputs change only)` : line;
}

function addressList(title, addresses) {
  if (!addresses.length) return [];
  const shown = addresses.slice(0, MAX_LISTED);
  const more = addresses.length - shown.length;
  return [
    title,
    "",
    ...shown.map((a) => `- \`${a}\``),
    ...(more > 0 ? [`- …and ${more} more`] : []),
    "",
  ];
}

const table = (rows) => [
  "| Type | Name | Value |",
  "| --- | --- | --- |",
  ...rows.map((r) => `| ${r.type} | \`${r.name}\` | \`${r.value}\` |`),
];

/**
 * The DNS records to add (or that Terraform manages), from the outputs.
 * mode: "plan" (the PR comment) or "apply" (the deploy job's summary, where
 * the records are the next step and stand out).
 */
export function dnsSection(outputs, mode = "plan") {
  if (!outputs) return [];
  const lines = [];
  const automated = outputs.dns_automated === true;
  const siteEnabled = outputs.site_enabled === true;
  const status = outputs.certificate_status || {};
  // unknown values (before the first apply) are missing from a plan's
  // outputs: list only complete records
  const complete = (r) => r && r.name && r.value;
  const validationRows = Object.values(
    outputs.acm_validation_records || {},
  ).filter(complete);
  const siteRows = Object.entries(outputs.dns_records || {})
    .map(([name, r]) => ({ ...r, name }))
    .filter(complete);

  const pending = Object.entries(status).filter(
    ([, s]) => s && s !== "ISSUED",
  );

  if (validationRows.length) {
    const rows = validationRows;
    const statusLine = Object.entries(status).length
      ? `Certificate status: ${Object.entries(status)
          .map(([d, s]) => `\`${d}\` ${s || "(not created yet)"}`)
          .join(", ")}.`
      : "";
    if (automated) {
      lines.push(
        "### DNS: certificate validation",
        "",
        "Terraform manages these records in Cloudflare (DNS only).",
        "",
        ...table(rows),
        "",
      );
    } else {
      const action = !siteEnabled && mode === "apply";
      lines.push(
        action
          ? "## 👉 Action needed: add these DNS records"
          : "### DNS: certificate validation records",
        "",
        action
          ? "Add both CNAMEs at the DNS provider exactly as shown (DNS only, not proxied), and **leave them there for good**: ACM renews the certificates through them. Then open a pull request into `main` setting `site_enabled = true` in `infra/terraform.tfvars` (infra/README.md, step 6)."
          : "Added by hand at the DNS provider (DNS only). Leave them in place: ACM renews through them.",
        "",
        ...table(rows),
        "",
      );
    }
    if (statusLine) lines.push(statusLine, "");
    if (siteEnabled && pending.length && !automated && mode === "plan") {
      lines.push(
        `> [!WARNING]\n> ${pending.map(([d]) => `\`${d}\``).join(" and ")} ${pending.length > 1 ? "are" : "is"} not issued yet. Make sure the validation records above are in DNS before merging: the apply waits up to 45 minutes for them, then fails.`,
        "",
      );
    }
  } else if (mode === "plan") {
    lines.push(
      "### DNS",
      "",
      "The certificates' validation records will be known after the apply; the deploy job's summary will list them.",
      "",
    );
  }

  if (siteRows.length) {
    const rows = siteRows;
    if (automated) {
      lines.push(
        "### DNS: the site",
        "",
        "Terraform manages these records in Cloudflare (DNS only).",
        "",
        ...table(rows),
        "",
      );
    } else {
      lines.push(
        mode === "apply"
          ? "## 👉 Add the site's DNS records"
          : "### DNS: the site's records",
        "",
        "Add (or keep) both CNAMEs at the DNS provider, DNS only. `play-origin` is how CloudFront reaches the load balancer, which admits only CloudFront.",
        "",
        ...table(rows),
        "",
      );
    }
  } else if (siteEnabled && mode === "plan") {
    lines.push(
      "### DNS: the site's records",
      "",
      `The \`play\` and \`play-origin\` CNAMEs will be known after the apply; ${automated ? "Terraform creates them in Cloudflare" : "the deploy job's summary will list them"}.`,
      "",
    );
  }
  return lines;
}

function footer({ sha, runUrl }) {
  const parts = [
    sha && `Commit ${sha.slice(0, 7)}`,
    runUrl && `[workflow run](${runUrl})`,
  ].filter(Boolean);
  return parts.length ? ["", `<sub>${parts.join(" · ")}</sub>`] : [];
}

/** The pull request comment (and job summary) for a plan run. */
export function buildPlanComment({
  planText,
  outputs,
  failedStage,
  errorText,
  runUrl,
  sha,
  maxLength = MAX_COMMENT,
} = {}) {
  const head = [MARKER, "## Terraform plan: production", ""];
  const rest = [];
  const failed = Boolean(failedStage);

  if (failed) {
    head.push(
      `❌ **\`terraform ${failedStage}\` failed.** Nothing can be applied until this is fixed.`,
      "",
    );
    if (failedStage === "fmt") {
      head.push("Run `terraform fmt -recursive infra` and commit the result.", "");
    }
    const { text, truncated } = tail(
      stripAnsi(errorText || "(no output)").trim(),
      MAX_ERROR,
    );
    const f = fence(text);
    head.push(
      ...(truncated ? ["(the end of the output; the rest is in the workflow run)", ""] : []),
      `${f}\n${text}\n${f}`,
      "",
    );
  } else {
    const parsed = parsePlan(planText);
    head.push(countsLine(parsed) || "❔ Could not read the plan's summary.", "");
    if (parsed.destroy.length || parsed.replace.length) {
      head.push(
        "> [!CAUTION]\n> This plan destroys or replaces resources. Check them before merging: a replaced database or bucket loses its data.",
        "",
        ...addressList("**Destroyed:**", parsed.destroy),
        ...addressList("**Replaced** (destroyed, then created again):", parsed.replace),
      );
    }
    head.push(...dnsSection(outputs, "plan"));
    head.push("Merging into `main` applies exactly this plan's changes (re-planned at merge time).", "");
  }

  const end = footer({ sha, runUrl });
  const body = failed ? "" : planBody(planText || "");
  if (body) {
    const used = [...head, ...end].join("\n").length + 2;
    rest.push(
      codeBlock("Full plan", toDiff(body), {
        budget: maxLength - used,
        lang: "diff",
        runUrl,
      }),
    );
  }
  return [...head, ...rest, ...end].join("\n") + "\n";
}

/** The deploy job's summary after an apply. */
export function buildApplySummary({
  planText,
  outputs,
  failedStage,
  errorText,
  runUrl,
  sha,
  maxLength = MAX_COMMENT,
} = {}) {
  const lines = ["# Infrastructure: production", ""];
  if (failedStage) {
    const { text } = tail(stripAnsi(errorText || "").trim(), MAX_ERROR);
    const f = fence(text);
    lines.push(
      `❌ **\`terraform ${failedStage}\` failed.** The app and server were not deployed.`,
      "",
      `${f}\n${text}\n${f}`,
      "",
    );
  } else {
    const parsed = parsePlan(planText);
    const line = countsLine(parsed);
    lines.push(
      line ? `Applied. ${line.replace(/^\S+ /, "")}` : "Applied.",
      "",
    );
    if (outputs && outputs.site_enabled === false) {
      lines.push(
        "Phase 1: only the certificates exist. The app and server deploys are skipped until the site is enabled.",
        "",
      );
    }
  }
  lines.push(...dnsSection(outputs, "apply"));
  const end = footer({ sha, runUrl });
  const body = planBody(planText || "");
  if (body) {
    const used = [...lines, ...end].join("\n").length + 2;
    lines.push(
      codeBlock("Plan that was applied", toDiff(body), {
        budget: maxLength - used,
        lang: "diff",
        runUrl,
      }),
    );
  }
  return [...lines, ...end].join("\n") + "\n";
}

// --- CLI ------------------------------------------------------------------------

const readText = (path) =>
  path && existsSync(path) ? readFileSync(path, "utf8") : "";

const readJson = (path) => {
  const text = readText(path);
  if (!text.trim()) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
};

export function parseArgs(argv) {
  const [mode, ...rest] = argv;
  const options = {};
  for (let i = 0; i < rest.length; i += 2) {
    const key = rest[i].replace(/^--/, "");
    options[key] = rest[i + 1];
  }
  return { mode, options };
}

// (compare real, URL-encoded paths so spaces and symlinks don't break this)
const isMain =
  process.argv[1] &&
  import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href;
if (isMain) {
  const { mode, options } = parseArgs(process.argv.slice(2));
  const input = {
    planText: readText(options.plan),
    outputs: readJson(options.outputs),
    failedStage: options["failed-stage"] || "",
    errorText: readText(options.log),
    runUrl: process.env.RUN_URL,
    sha: process.env.SHA,
  };
  if (mode === "plan") process.stdout.write(buildPlanComment(input));
  else if (mode === "apply") process.stdout.write(buildApplySummary(input));
  else {
    process.stderr.write("usage: infra-summary.mjs plan|apply [options]\n");
    process.exit(2);
  }
}
