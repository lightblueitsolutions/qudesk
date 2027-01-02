#!/usr/bin/env bash
# Runs a program whose words may quote private data, in a log that everyone can read. Shows the
# migration files it applied and, when it failed, the error's number; nothing else it said.
set -uo pipefail
out=$("$@" 2>&1)
code=$?
grep -oE 'Applying migration [0-9]{14}_[a-z0-9_]+\.sql' <<<"$out"
[ "$code" -eq 0 ] && { echo "Done"; exit 0; }
grep -oE '(SQLSTATE|ERROR):? *[0-9A-Z]{5}\b' <<<"$out" | sort -u
echo "::error::$(basename "$1") stopped with code $code"
exit "$code"
