# QuDesk TV (Android TV wrapper)

A one-activity WebView app (06 §8) that opens the QuDesk `/tv` page full screen, keeps the
screen on, opens by itself after a start, reloads when the network returns and lets the voice
play without a tap. All logic lives in the web page.

- **Set up a TV:** [docs/sop/tv-setup.md](../../docs/sop/tv-setup.md).
- **Version:** `version.json`. Raise `code` and `name` with every change; a TV takes only a higher code.
- **Signing (D-0403):** one permanent key, made once with `scripts/make-key.sh`, kept in the owner's
  password manager and in the GitHub environment `tv-app-key`, never here. `signing-certificate.txt` holds its
  fingerprint, and `scripts/build-signed.sh` refuses any other key.
- **Publishing (D-0402):** the workflow "App files" builds and signs on `main` and adds the app to
  the bucket `app-files`. `https://www.qudesk.in/tv.apk` leads to it.
- **Tests:** the workflow "TV app" runs `scripts/update-test.sh` on an Android device: an update
  keeps the TV paired, an app with another key is refused, and after a restart the app is back.

Build one for a test:

    gradle -p apps/tv-android assembleDebug -PtvUrl=https://<your QuDesk address>/tv
