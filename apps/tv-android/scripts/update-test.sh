#!/usr/bin/env bash
# "A new version installed over the old one: the TV stays paired and works" (D-0403), on an
# Android device or emulator reachable by adb. It builds the app twice with one test key, lets
# the first pair, installs the second over it and looks whether the same TV comes back. Then it
# tries one signed with another key, which the TV must refuse: that is why there is one key.
# Last, the device is restarted in two ways, and the app must come back by itself, and ask again
# when the permission for that is lost.
set -euo pipefail
app=$(cd "$(dirname "$0")/.." && pwd)
work=$(mktemp -d)
seen=$work/seen
touch "$seen"
node "$app/scripts/update-test-page.mjs" "$seen" & page=$!
trap 'kill $page; rm -rf "$work"' EXIT
sdk=$(ls -d "$ANDROID_HOME"/build-tools/* | sort -V | tail -1)

key() { # name
  bash "$app/scripts/make-key.sh" "$work/$1" > /dev/null
}
build() { # version code, key, out
  TV_KEYSTORE_PATH="$work/$2/qudesk-tv-key.p12" gradle -q -p "$app" assembleDebug --no-daemon -PtvUrl=http://10.0.2.2:8099/tv -PtvVersionCode="$1"
  "$sdk/apksigner" sign --ks "$work/$2/qudesk-tv-key.p12" --ks-type pkcs12 --ks-key-alias qudesk-tv \
    --ks-pass "file:$work/$2/TV_KEYSTORE_PASSWORD" --out "$3" "$app/app/build/outputs/apk/debug/app-debug.apk"
}
opened() { # how many times the page was opened so far must grow; prints the TV's secret
  local before=$1
  for _ in $(seq 1 60); do
    [ "$(wc -l < "$seen")" -gt "$before" ] && { tail -1 "$seen"; return; }
    sleep 2
  done
  { adb shell appops get com.qudesk.tv SYSTEM_ALERT_WINDOW; adb logcat -d | grep -iE 'qudesk|background activity|chromium' | tail -40; } >&2 || true
  echo "The app did not open its page" >&2; return 1
}
start() { adb shell am start -W -n com.qudesk.tv/.MainActivity > /dev/null; }

key first; key second
build 101 first "$work/old.apk"
build 102 first "$work/new.apk"
build 103 second "$work/stranger.apk"

adb uninstall com.qudesk.tv > /dev/null 2>&1 || true
adb install "$work/old.apk"
start
old=$(opened 0)
# The browser inside the app writes its store to disk a moment later, as on a TV that runs for days.
sleep 8

n=$(wc -l < "$seen")
adb install -r "$work/new.apk"
start
new=$(opened "$n")
adb shell dumpsys package com.qudesk.tv | grep -q "versionCode=102" || { echo "The new version is not there"; exit 1; }
[ "$old" = "$new" ] || { echo "The TV forgot its pairing: it came back as another TV"; exit 1; }
echo "Updated from 101 to 102: the same TV came back."

if adb install -r "$work/stranger.apk"; then echo "A build with another key was taken"; exit 1; fi
echo "A build with another key was refused, as Android does."

# What a person allows on the page that the app opens on its first start (TV set-up guide).
adb shell appops set com.qudesk.tv SYSTEM_ALERT_WINDOW allow
restarted() { # how; waits for another start of the device, and that one finished; the connection drops in between
  local n boot now
  n=$(wc -l < "$seen")
  boot=$(adb shell cat /proc/sys/kernel/random/boot_id)
  "$@" || true
  for _ in $(seq 1 100); do
    sleep 3
    now=$(timeout 10 adb shell 'cat /proc/sys/kernel/random/boot_id; getprop sys.boot_completed' 2>/dev/null | tr '\r\n' '  ' || true)
    [[ $now == *" 1"* && $now != *"$boot"* ]] && break
  done
  [ "$old" = "$(opened "$n")" ] || { echo "After a restart another TV came back, or none"; exit 1; }
}
# Android writes that choice to its disk late, but always when it is restarted from its menu (guide, step 8).
restarted adb shell svc power reboot
echo "Restarted from the menu: the app opened by itself as the same TV."
# This way Android has no time to write anything, as when the plug is pulled.
restarted adb reboot
echo "Restarted without notice: the app opened by itself as the same TV."

# When Android lost that choice, the app asks once more, and only once.
asks() { # whether the page of the TV's own settings stands in front after a start of the app
  adb shell am force-stop com.qudesk.tv
  start
  sleep 8
  local front
  front=$(adb shell dumpsys activity activities | grep -i topResumedActivity || true)
  echo "In front: $front" >&2
  [ -n "$front" ] || { echo "Nothing stands in front" >&2; exit 1; }
  [[ $front == *settings* ]]
}
adb shell appops set com.qudesk.tv SYSTEM_ALERT_WINDOW default
asks || { echo "The permission was lost and the app did not ask again"; exit 1; }
if asks; then echo "The app asks at every start"; exit 1; fi
echo "Permission lost: the app asked once more, then no more."
