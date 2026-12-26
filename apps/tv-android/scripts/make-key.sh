#!/usr/bin/env bash
# Makes the one permanent signing key of the TV app (D-0403). Once, on the owner's own computer.
# Needs only openssl, which every Mac has. It prints no password and no key: it leaves them in
# a folder, one file per GitHub secret, to be copied from there and then deleted.
#   bash apps/tv-android/scripts/make-key.sh <new folder>
set -euo pipefail
dir=${1:?give a new folder, for example ~/Desktop/qudesk-tv-key}
[ -e "$dir" ] && { echo "$dir is there already. A second key can't update the TVs of the first one, so nothing was made."; exit 1; }
umask 077
mkdir -p "$dir"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

printf '%s' "$(openssl rand -hex 24)" > "$dir/TV_KEYSTORE_PASSWORD"
cp "$dir/TV_KEYSTORE_PASSWORD" "$dir/TV_KEY_PASSWORD"
printf 'qudesk-tv' > "$dir/TV_KEY_ALIAS"
# 35 years: Android wants a key that outlives the app.
openssl req -x509 -newkey rsa:4096 -sha256 -days 12775 -nodes -subj "/CN=QuDesk TV/O=LIGHT BLUE IT SOLUTIONS" \
  -keyout "$work/key.pem" -out "$work/cert.pem" 2>/dev/null
openssl pkcs12 -export -name qudesk-tv -inkey "$work/key.pem" -in "$work/cert.pem" \
  -out "$dir/qudesk-tv-key.p12" -passout "file:$dir/TV_KEYSTORE_PASSWORD"
openssl base64 -A -in "$dir/qudesk-tv-key.p12" -out "$dir/TV_KEYSTORE_BASE64"

echo "Made in $dir. The fingerprint is not secret; it goes into apps/tv-android/signing-certificate.txt:"
openssl x509 -in "$work/cert.pem" -noout -fingerprint -sha256 | sed 's/.*=//; s/://g' | tr 'A-F' 'a-f'
