#!/usr/bin/env bash
# Runs a program whose words may quote private data, in a log that everyone can read. Shows the
# migration files it applied and, when it failed, the error's number and a few fixed words; nothing else.
set -uo pipefail
out=$("$@" 2>&1)
code=$?
grep -oE 'Applying migration [0-9]{14}_[a-z0-9_]+\.sql' <<<"$out"
[ "$code" -eq 0 ] && { echo "Done"; exit 0; }
grep -oE 'SQLSTATE:? *[0-9A-Z]{5}\b|ERROR: +[0-9A-Z]{5}$' <<<"$out" | sort -u
# Fixed words that can hold nothing of ours, for a failure without a number.
grep -oE 'Connection refused|password authentication failed|timeout expired|server closed the connection|statement timeout|lock timeout|No space left on device' <<<"$out" | sort -u
echo "::error::$(basename "$1") stopped with code $code"
exit "$code"
