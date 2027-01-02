#!/usr/bin/env bash
# One email per fault (D-0264): a failed run makes GitHub email the owner. Says told=yes when the
# run before this one saw the same fault and its email went out within the last <hours>.
# Usage: one-email.sh <workflow file> <hours> <job name>. If GitHub cannot be asked, the owner is told again.
set -uo pipefail
runs="repos/$GITHUB_REPOSITORY/actions/workflows/$1/runs"
since=$(date -u -d "$2 hours ago" +%Y-%m-%dT%H:%M:%SZ)
told=no
emails=$(gh api -X GET "$runs" -f status=failure -f "created=>$since" -f per_page=1 --jq .total_count) || emails=0
if [ "${emails:-0}" -gt 0 ]; then
  before=$(gh api -X GET "$runs" -f status=completed -f per_page=20 --jq '[.workflow_runs[] | select(.conclusion == "success" or .conclusion == "failure")][0].id // empty') || before=
  # Still down at the run before: it failed, or it stayed quiet for this same reason.
  down=$([ -n "$before" ] && JOB="$3" gh api "repos/$GITHUB_REPOSITORY/actions/runs/$before/jobs" \
    --jq '[.jobs[] | select(.name == env.JOB) | select(.conclusion == "failure" or any(.steps[]?; .name == "Already told" and .conclusion == "success"))] | length') || down=0
  [ "${down:-0}" -gt 0 ] && told=yes
fi
echo "told=$told" | tee -a "${GITHUB_OUTPUT:-/dev/null}"
