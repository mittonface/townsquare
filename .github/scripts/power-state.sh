#!/usr/bin/env bash
# The stored power mode (infra/README.md, "Power modes"), shared by the
# Deploy, Infrastructure plan and Power workflows.
#
# The mode lives next to the Terraform state, in the state bucket:
#   s3://$TF_STATE_BUCKET/townsquare/production.power.json
#   {"mode": "idle", "db_snapshot": "", "updated_at": "...", "run": "..."}
# No object means "on" (a fresh setup). db_snapshot is the power-off
# snapshot: the one the database was saved to (mode off), or is being
# restored from (coming back on).
#
# Usage:
#   power-state.sh read [--no-env]  mode and snapshot to $GITHUB_OUTPUT
#                                   (mode=, db_snapshot=) and, unless
#                                   --no-env, the TF_VAR_* the workflows
#                                   pass to Terraform to $GITHUB_ENV
#   power-state.sh write MODE [SNAPSHOT]
#   power-state.sh db-status        the database's RDS status, or "missing"
#   power-state.sh latest-snapshot  the newest available power-off snapshot,
#                                   or nothing
#
# Env: TF_STATE_BUCKET, AWS_REGION, DB_INSTANCE (townsquare-production),
# and for write: RUN_URL.
set -euo pipefail

: "${TF_STATE_BUCKET:?}" "${AWS_REGION:?}" "${DB_INSTANCE:?}"
KEY="townsquare/production.power.json"
SNAPSHOT_PREFIX="$DB_INSTANCE-power-off-"

db_status() {
  local out
  if out=$(aws rds describe-db-instances --db-instance-identifier "$DB_INSTANCE" \
    --query 'DBInstances[0].DBInstanceStatus' --output text 2>&1); then
    echo "$out"
  elif grep -q DBInstanceNotFound <<<"$out"; then
    echo missing
  else
    echo "$out" >&2
    return 1
  fi
}

latest_snapshot() {
  aws rds describe-db-snapshots --snapshot-type manual \
    --query "reverse(sort_by(DBSnapshots[?starts_with(DBSnapshotIdentifier, '$SNAPSHOT_PREFIX') && Status == 'available'], &SnapshotCreateTime))[0].DBSnapshotIdentifier" \
    --output text | sed 's/^None$//'
}

read_record() {
  local file err
  file=$(mktemp)
  err=$(mktemp)
  if aws s3api get-object --bucket "$TF_STATE_BUCKET" --key "$KEY" "$file" >/dev/null 2>"$err"; then
    cat "$file"
  elif grep -Eq 'NoSuchKey|Not Found|404' "$err"; then
    echo '{}'
  else
    # never guess: "on" by mistake would start (or recreate) everything
    cat "$err" >&2
    echo "::error::Could not read s3://$TF_STATE_BUCKET/$KEY" >&2
    return 1
  fi
}

case "${1:-}" in
  read)
    record=$(read_record)
    mode=$(jq -r '.mode // "on"' <<<"$record")
    snapshot=$(jq -r '.db_snapshot // ""' <<<"$record")
    case "$mode" in
      on | idle | off) ;;
      *)
        echo "::error::The stored power mode is \"$mode\"; expected on, idle or off."
        exit 1
        ;;
    esac

    final="" restore=""
    if [ "$mode" = off ]; then
      final=$snapshot
    else
      restore=$snapshot
      # Never let Terraform create an empty database while a power-off
      # snapshot exists: if it's gone, restore the newest one.
      status=""
      [ -n "$restore" ] || status=$(db_status)
      if [ "$status" = missing ]; then
        restore=$(latest_snapshot)
        if [ -n "$restore" ]; then
          echo "::warning::The database doesn't exist: Terraform will restore it from $restore."
        fi
      fi
    fi

    echo "Power: $mode${snapshot:+ (snapshot $snapshot)}"
    {
      echo "mode=$mode"
      echo "db_snapshot=$snapshot"
    } >>"${GITHUB_OUTPUT:-/dev/stdout}"
    [ "${2:-}" = --no-env ] && exit 0
    {
      echo "TF_VAR_power=$mode"
      echo "TF_VAR_db_final_snapshot_identifier=$final"
      echo "TF_VAR_db_restore_snapshot_identifier=$restore"
    } >>"${GITHUB_ENV:-/dev/stdout}"
    ;;

  write)
    mode=${2:?mode}
    snapshot=${3:-}
    file=$(mktemp)
    jq -n --arg mode "$mode" --arg snapshot "$snapshot" \
      --arg at "$(date -u +%Y-%m-%dT%H:%M:%SZ)" --arg run "${RUN_URL:-}" \
      '{mode: $mode, db_snapshot: $snapshot, updated_at: $at, run: $run}' >"$file"
    aws s3api put-object --bucket "$TF_STATE_BUCKET" --key "$KEY" --body "$file" \
      --content-type application/json --server-side-encryption AES256 >/dev/null
    echo "Stored power mode: $(cat "$file")"
    ;;

  db-status) db_status ;;
  latest-snapshot) latest_snapshot ;;

  *)
    echo "usage: $0 read | write MODE [SNAPSHOT] | db-status | latest-snapshot" >&2
    exit 2
    ;;
esac
