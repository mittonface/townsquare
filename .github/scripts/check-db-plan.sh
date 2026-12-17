#!/usr/bin/env bash
# Guard for the Power workflow: refuse a saved Terraform plan that would do
# something to the database it shouldn't.
#
# Usage (from infra/): check-db-plan.sh PLANFILE ALLOW
#   ALLOW is what the plan may do to aws_db_instance:
#     none            no create, delete or replace (any in-place update is fine)
#     restore:<snap>  create only from that snapshot (power on/idle from off)
#     delete:<snap>   delete only with that final snapshot, never skipped
#                     (power off)
set -euo pipefail

plan=${1:?plan file}
allow=${2:?allow}

changes=$(terraform show -json "$plan" | jq -c '
  [.resource_changes[]? | select(.type == "aws_db_instance")
   | select(any(.change.actions[]; . == "create" or . == "delete"))
   | {address, actions: .change.actions,
      snapshot: .change.after.snapshot_identifier,
      final: .change.before.final_snapshot_identifier,
      skip: .change.before.skip_final_snapshot,
      protected: .change.before.deletion_protection}]')

if [ "$changes" = "[]" ]; then
  echo "Database: no create or delete planned."
  exit 0
fi
echo "Database changes planned: $changes"

fail() {
  echo "::error::Refusing this plan: $1 ($changes)"
  exit 1
}

kind=${allow%%:*}
snap=${allow#*:}
jq -e 'all(.[]; (.actions | length) == 1)' <<<"$changes" >/dev/null ||
  fail "it would replace the database"
case "$kind" in
  restore)
    [ -n "$snap" ] || fail "no restore snapshot"
    jq -e --arg s "$snap" 'all(.[]; .actions == ["create"] and .snapshot == $s)' <<<"$changes" >/dev/null ||
      fail "the database may only be created by restoring $snap"
    ;;
  delete)
    [ -n "$snap" ] || fail "no final snapshot name"
    jq -e --arg s "$snap" 'all(.[]; .actions == ["delete"] and .final == $s and .skip == false and .protected == false)' <<<"$changes" >/dev/null ||
      fail "the database may only be deleted with the final snapshot $snap"
    ;;
  *) fail "no database create or delete is allowed here" ;;
esac
echo "Database change allowed ($allow)."
