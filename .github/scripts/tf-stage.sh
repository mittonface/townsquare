#!/usr/bin/env bash
# Sourced (not run) by the Deploy and Infrastructure plan workflows and the
# terraform-init action:
#
#   logs=$RUNNER_TEMP/tf; mkdir -p "$logs"
#   . ../.github/scripts/tf-stage.sh
#   stage init tf_init
#   stage plan terraform plan ...
#
# stage NAME CMD...  runs CMD, keeps its output in $logs/NAME.log, and on
#                    failure writes failed=NAME to $GITHUB_OUTPUT and exits
#                    with $TF_STAGE_EXIT (default 1; the plan workflow sets 0,
#                    so it can still post a comment about the failure).
# tf_init [--no-backend]  terraform init against the production state
#                    (TF_STATE_BUCKET, AWS_REGION), or with no backend at all
#                    (validation; no credentials).

stage() {
  local name=$1
  shift
  echo "::group::terraform $name"
  "$@" 2>&1 | tee "$logs/$name.log"
  local rc=${PIPESTATUS[0]}
  echo "::endgroup::"
  if [ "$rc" -ne 0 ]; then
    echo "::error::terraform $name failed"
    echo "failed=$name" >> "$GITHUB_OUTPUT"
    exit "${TF_STAGE_EXIT:-1}"
  fi
}

tf_init() {
  if [ "${1:-}" = "--no-backend" ]; then
    terraform init -backend=false -input=false -no-color
    return
  fi
  terraform init -input=false -no-color \
    -backend-config="bucket=$TF_STATE_BUCKET" \
    -backend-config="key=townsquare/production.tfstate" \
    -backend-config="region=$AWS_REGION" \
    -backend-config="encrypt=true" \
    -backend-config="use_lockfile=true"
}
