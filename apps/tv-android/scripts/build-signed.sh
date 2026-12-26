#!/usr/bin/env bash
# Builds the TV app, signs it with the permanent key and checks that it is that key (D-0403).
#   TV_KEYSTORE_BASE64, TV_KEYSTORE_PASSWORD, TV_KEY_ALIAS, TV_KEY_PASSWORD; bash build-signed.sh <out.apk>
set -euo pipefail
out=$PWD/${1:?where to}
app=$(cd "$(dirname "$0")/.." && pwd)
want=$(tr -d '[:space:]' < "$app/signing-certificate.txt")
[[ $want =~ ^[0-9a-f]{64}$ ]] || { echo "::error::apps/tv-android/signing-certificate.txt does not hold the fingerprint of the key yet."; exit 1; }

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
(umask 077; printf '%s' "$TV_KEYSTORE_BASE64" | base64 -d > "$work/tv.p12")
unset TV_KEYSTORE_BASE64
TV_KEYSTORE_PATH="$work/tv.p12" gradle -p "$app" assembleRelease --no-daemon -PtvUrl="${TV_URL:-https://www.qudesk.in/tv}"
apk=$app/app/build/outputs/apk/release/app-release.apk
sdk=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)
# Each signature of the app names its key; the wording before it differs between versions of the tool.
got=$("$sdk/apksigner" verify --print-certs "$apk" | sed -n 's/.*certificate SHA-256 digest: *\([0-9a-f]\{64\}\).*/\1/p' | sort -u)
[ -n "$got" ] || { echo "::error::The signature of the TV app could not be read."; exit 1; }
[ "$got" = "$want" ] || { echo "::error::The TV app was signed with another key than the permanent one. No TV could update to it."; exit 1; }
cp "$apk" "$out"
echo "Signed with the permanent key."
