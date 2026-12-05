# QuDesk TV (Android TV wrapper)

A one-activity WebView app (06 §8) that opens the QuDesk `/tv` page full screen, keeps the
screen on, starts on boot, reloads when the network returns and lets the voice play without
a tap. All logic lives in the web page.

Build (CI does this on every change under `apps/tv-android/`):

    gradle -p apps/tv-android assembleRelease -PtvUrl=https://<your QuDesk address>/tv

Signing: the release APK is signed only when `TV_KEYSTORE_PATH`, `TV_KEYSTORE_PASSWORD`,
`TV_KEY_ALIAS` and `TV_KEY_PASSWORD` are set (the owner's key, kept out of the repository).
Without them CI builds a debug APK for testing.

Install: the newest APK is served by the app at `https://www.qudesk.in/tv.apk` (the "TV app"
workflow commits it to `public/tv.apk` on pull requests that change the app; decision D-0113).
On the TV, open the Downloader app (or a browser), enter that address, allow installs from it,
open QuDesk TV, then pair it from Settings, Displays with the code it shows. Until the owner's
signing key exists this is a debug-signed build: fine for testing, and a signed release
replaces it (uninstall the debug app first, since the signatures differ).
