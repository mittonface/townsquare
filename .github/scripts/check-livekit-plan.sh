#!/usr/bin/env bash
# Guard for the Power workflow: a power switch only starts or stops LiveKit's
# compute (the instance, its attachments, the ECS service). Refuse a saved
# plan that would delete or replace what must outlive it: the Elastic IP the
# DNS records point at, the certificate volume (Let's Encrypt rate limits),
# the API key and secret, the DNS records themselves.
#
# Usage (from infra/): check-livekit-plan.sh PLANFILE
#   or, with the plan already as JSON: PLAN_JSON=file check-livekit-plan.sh -
set -euo pipefail

plan=${1:?plan file}
if [ -n "${PLAN_JSON:-}" ]; then
  json=$(cat "$PLAN_JSON")
else
  json=$(terraform show -json "$plan")
fi

changes=$(jq -c '
  [.resource_changes[]?
   | select(
       (.type == "aws_eip" and .name == "livekit") or
       (.type == "aws_ebs_volume" and .name == "livekit_data") or
       (.type == "aws_secretsmanager_secret" and .name == "livekit") or
       (.type == "aws_secretsmanager_secret_version" and .name == "livekit") or
       (.type == "random_password" and (.name | startswith("livekit_"))) or
       (.type == "cloudflare_dns_record" and .name == "livekit"))
   | select(any(.change.actions[]; . == "delete"))
   | {address, actions: .change.actions}]' <<<"$json")

if [ "$changes" = "[]" ]; then
  echo "LiveKit: its address, certificate volume, secret and DNS records stay."
  exit 0
fi
echo "::error::Refusing this plan: a power switch must not delete or replace LiveKit's address, certificate volume, secret or DNS records ($changes)"
exit 1
