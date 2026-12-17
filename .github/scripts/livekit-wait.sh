#!/usr/bin/env bash
# Wait until self-hosted LiveKit (infra/site/livekit.tf) is up, used by the
# Deploy and Power workflows after an apply that (re)starts it.
#
#   1. its ECS service has one task running on the current revision, with no
#      other deployment left (a config or image change rolls it);
#   2. https://<livekit host>/ answers 200 ("OK") through Caddy, which also
#      proves the certificate is valid (curl verifies it).
#
# Usage: livekit-wait.sh HEALTH_URL
# Env: ECS_CLUSTER, ECS_SERVICE; LIVEKIT_TIMEOUT (seconds, default 1200: a
#      new instance boots, pulls both images and may request certificates).
# Writes a line to $GITHUB_STEP_SUMMARY.
set -euo pipefail

url=${1:?health url}
: "${ECS_CLUSTER:?}" "${ECS_SERVICE:?}"
timeout=${LIVEKIT_TIMEOUT:-1200}
deadline=$((SECONDS + timeout))

echo "Waiting for the $ECS_SERVICE service (up to ${timeout}s)"
while :; do
  # errors count as "not yet": on the first enable the deploy role's
  # permission to read the service is minutes old (IAM is eventually
  # consistent)
  state=$(aws ecs describe-services --cluster "$ECS_CLUSTER" --services "$ECS_SERVICE" \
    --query 'services[0].{d: length(deployments), r: runningCount, w: desiredCount, s: status}' \
    --output json 2>&1) || state="{\"error\": $(jq -Rs . <<<"$state")}"
  echo "$(date -u +%H:%M:%S) $state"
  if jq -e '.s == "ACTIVE" and .d == 1 and .r == .w and .w > 0' <<<"$state" >/dev/null 2>&1; then
    break
  fi
  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "::error::LiveKit's service did not settle in ${timeout}s. See its ECS service events, and the instance (EC2, townsquare-production-livekit; Session Manager)."
    exit 1
  fi
  sleep 15
done

echo "Waiting for $url"
while :; do
  code=$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 "$url" || true)
  echo "$(date -u +%H:%M:%S) HTTP $code"
  [ "$code" = 200 ] && break
  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "::error::$url did not answer 200 in ${timeout}s (last: $code). Check the DNS records, then the caddy and livekit logs (CloudWatch, /ecs/townsquare-production/livekit)."
    exit 1
  fi
  sleep 10
done

echo "LiveKit is up."
printf "### LiveKit\n\nUp: \`%s\` answers 200.\n" "$url" >>"${GITHUB_STEP_SUMMARY:-/dev/null}"
