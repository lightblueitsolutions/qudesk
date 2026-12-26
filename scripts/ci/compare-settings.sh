#!/usr/bin/env bash
# compare-settings.sh want.json have.json: names every setting of `want` that is not the same in
# `have`. Names only: a value could be private.
set -euo pipefail
different=$(jq -rn --slurpfile want "$1" --slurpfile have "$2" \
  '$want[0] | to_entries[] | select((.value | tostring | gsub("\\s+$"; "")) != ($have[0][.key] | tostring | gsub("\\s+$"; ""))) | .key')
if [ -n "$different" ]; then
  echo "::error::These sign-in settings are not as written in supabase/auth: ${different//$'\n'/, }"
  exit 1
fi
echo "Every setting is as written."
