// The Power workflow's LiveKit guard (.github/scripts/check-livekit-plan.sh):
// a power switch may start or stop LiveKit's compute, never delete its
// address, certificate volume, secret or DNS records.
import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const script = path.resolve(
  __dirname,
  "../../../.github/scripts/check-livekit-plan.sh",
);

/** Run the guard on a plan with these resource changes. */
function check(changes) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "livekit-plan-"));
  const file = path.join(dir, "plan.json");
  fs.writeFileSync(
    file,
    JSON.stringify({
      resource_changes: changes.map(([type, name, actions]) => ({
        address: `module.site[0].${type}.${name}[0]`,
        type,
        name,
        change: { actions },
      })),
    }),
  );
  const result = spawnSync("bash", [script, "-"], {
    env: { ...process.env, PLAN_JSON: file },
    encoding: "utf8",
  });
  fs.rmSync(dir, { recursive: true });
  return result;
}

describe("check-livekit-plan.sh", () => {
  it("allows power on: the instance, its attachments and the service are created", () => {
    const result = check([
      ["aws_instance", "livekit", ["create"]],
      ["aws_eip_association", "livekit", ["create"]],
      ["aws_volume_attachment", "livekit_data", ["create"]],
      ["aws_ecs_service", "livekit", ["create"]],
      ["aws_eip", "livekit", ["no-op"]],
    ]);
    expect(result.status).toBe(0);
  });

  it("allows power idle/off: the compute is destroyed", () => {
    const result = check([
      ["aws_instance", "livekit", ["delete"]],
      ["aws_eip_association", "livekit", ["delete"]],
      ["aws_volume_attachment", "livekit_data", ["delete"]],
      ["aws_ecs_service", "livekit", ["delete"]],
      ["aws_db_instance", "main", ["delete"]],
    ]);
    expect(result.status).toBe(0);
  });

  for (const [type, name] of [
    ["aws_eip", "livekit"],
    ["aws_ebs_volume", "livekit_data"],
    ["aws_secretsmanager_secret", "livekit"],
    ["aws_secretsmanager_secret_version", "livekit"],
    ["random_password", "livekit_api_secret"],
    ["cloudflare_dns_record", "livekit"],
  ]) {
    it(`refuses deleting ${type}.${name}`, () => {
      const result = check([[type, name, ["delete"]]]);
      expect(result.status).toBe(1);
      expect(result.stdout).toContain("Refusing this plan");
    });

    it(`refuses replacing ${type}.${name}`, () => {
      expect(check([[type, name, ["delete", "create"]]]).status).toBe(1);
      expect(check([[type, name, ["create", "delete"]]]).status).toBe(1);
    });
  }

  it("allows in-place updates to what persists", () => {
    expect(check([["aws_eip", "livekit", ["update"]]]).status).toBe(0);
  });
});
