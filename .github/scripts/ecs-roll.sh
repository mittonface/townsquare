#!/usr/bin/env bash
# Roll the game server onto an image, used by the Deploy and Power workflows.
#
# Takes the newest revision of the task family (it carries Terraform's
# settings, infra/site/ecs.tf), swaps in IMAGE, registers that, points the
# service at it and waits for that one deployment, by its id, to complete.
# Waiting on the service as a whole (aws ecs wait services-stable) gave up
# while an older, failing deployment was still being replaced (#104).
#
# Usage: ecs-roll.sh [--register-only] IMAGE
#   --register-only: register the revision (task_definition= output) but
#   leave the service alone (the Power workflow creates the service on it)
# Env: ECS_CLUSTER, ECS_SERVICE, ECS_TASK_FAMILY, ECS_CONTAINER;
#      ROLL_TIMEOUT (seconds, default 1500). Writes task_definition= to
#      $GITHUB_OUTPUT and a line to $GITHUB_STEP_SUMMARY.
set -euo pipefail

register_only=false
if [ "${1:-}" = --register-only ]; then
  register_only=true
  shift
fi
image=${1:?image}
: "${ECS_TASK_FAMILY:?}" "${ECS_CONTAINER:?}"
timeout=${ROLL_TIMEOUT:-1500}
work=$(mktemp -d)

aws ecs describe-task-definition --task-definition "$ECS_TASK_FAMILY" \
  --query taskDefinition --output json >"$work/current.json"
jq --arg image "$image" --arg container "$ECS_CONTAINER" '
  .containerDefinitions |= map(if .name == $container then .image = $image else . end)
  | del(.taskDefinitionArn, .revision, .status, .requiresAttributes,
        .compatibilities, .registeredAt, .registeredBy, .deregisteredAt)
' "$work/current.json" >"$work/next.json"
arn=$(aws ecs register-task-definition --cli-input-json "file://$work/next.json" \
  --query taskDefinition.taskDefinitionArn --output text)
echo "Registered $arn"
echo "task_definition=$arn" >>"${GITHUB_OUTPUT:-/dev/null}"
[ "$register_only" = true ] && exit 0
: "${ECS_CLUSTER:?}" "${ECS_SERVICE:?}"

deployment=$(aws ecs update-service --cluster "$ECS_CLUSTER" --service "$ECS_SERVICE" \
  --task-definition "$arn" \
  --query "service.deployments[?status=='PRIMARY'] | [0].id" --output text)
echo "Waiting for deployment $deployment (up to ${timeout}s)"

deadline=$((SECONDS + timeout))
while :; do
  aws ecs describe-services --cluster "$ECS_CLUSTER" --services "$ECS_SERVICE" \
    --query "services[0].deployments[?id=='$deployment'] | [0]" --output json >"$work/deployment.json"
  state=$(jq -r '.rolloutState // "GONE"' "$work/deployment.json")
  running=$(jq -r '"\(.runningCount // 0)/\(.desiredCount // 0) running"' "$work/deployment.json")
  echo "$(date -u +%H:%M:%S) $state, $running"
  case "$state" in
    COMPLETED) break ;;
    FAILED)
      echo "::error::The deployment failed: $(jq -r '.rolloutStateReason // ""' "$work/deployment.json") See the ECS service events and the server logs."
      exit 1
      ;;
    GONE)
      echo "::error::Deployment $deployment is gone: another deployment replaced it."
      exit 1
      ;;
  esac
  if [ "$SECONDS" -ge "$deadline" ]; then
    echo "::error::Deployment $deployment did not complete in ${timeout}s. See the ECS service events and the server logs."
    exit 1
  fi
  sleep 15
done

echo "Running $arn"
printf "### Server\n\nRunning \`%s\` (image \`%s\`).\n" "$arn" "$image" >>"${GITHUB_STEP_SUMMARY:-/dev/null}"
