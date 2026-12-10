# BBS সভা — Android app (v1.25)

The app is a thin Flutter shell around the **live website**. It shows the website in a WebView, so every
website change appears in the app without a new APK. Website features are never re-built in Flutter.

What the app adds around the website:
- certificate pinning for the self-signed test server (`lib/security/`)
- downloads and uploads that work inside a WebView (`lib/downloads/`, `lib/bridge/`)
- back button, pull-to-refresh, the offline screen and the update check (`lib/update/`)
- scanning a paper notice with the camera for the meeting form (v1.27, `lib/scan/`)
- the user's own meetings without internet, from the last sync (v1.27, `lib/offline/`)

Android only (minSdk 24 = Android 7.0; targetSdk = the latest supported by Flutter 3.50).
No location permission.

## Folder map

| Path | What it is |
|---|---|
| `lib/config.dart` | `BASE_URL`, `ALLOWED_HOSTS`, `PINNED_CERT_SHA256` (all `--dart-define`) |
| `lib/security/cert_pin.dart` | `isTrustedCert(host, der)` — the pin check |
| `lib/security/pinned_http.dart` | the one `HttpClient` for every Dart request |
| `lib/navigation/url_policy.dart` | which URLs open in the app, outside, or never |
| `lib/bridge/` | JavaScript ↔ Dart handlers; later parts plug in here |
| `lib/push/` | push notifications (v1.26): Firebase, permission, token registration, taps |
| `lib/downloads/` | save to Downloads, open a downloaded file |
| `lib/update/` | update check and APK install |
| `lib/screens/` | the WebView shell, the in-app PDF / image viewer and the Bangla status screens |
| `android/app/src/main/kotlin/.../MainActivity.kt` | saving to Downloads (MediaStore) |
| `tool/brand/` | logo used to generate the icon and splash |

## Run on the emulator or a phone

```sh
cd mobile
flutter pub get
flutter devices                 # list emulators / phones
flutter run                     # debug build on the selected device
```

Phone: turn on Developer options → USB debugging, connect by USB and accept the prompt.
The phone must reach the server (`203.112.218.75:8443` from the internet, `192.168.218.197:8443` in the office LAN).

To use the office LAN address:

```sh
flutter run --dart-define=BASE_URL=https://192.168.218.197:8443
```

## Checks

```sh
flutter analyze                 # must be clean
flutter test                    # unit tests (test/cert_pin_test.dart, test/version_check_test.dart)
```

## Build a release APK

Publish the **arm64** APK (almost every office phone of the last years is 64-bit ARM):

```sh
cd mobile
flutter build apk --release --target-platform android-arm64
```

The APK file is created at:

```
mobile/build/app/outputs/flutter-apk/app-release.apk
```

Sizes measured on 2026-12-06 (pdfrx's PDFium included):

| Build | Size | Installs on |
|---|---|---|
| `--target-platform android-arm64` (**publish this**) | about 27 MB | 64-bit ARM phones (nearly all) |
| universal (`flutter build apk --release`) | about 72 MB | also old 32-bit ARM phones and x86_64 emulators |
| debug | about 250 MB | testing only, never publish |

The server offers one APK for everyone, and the in-app update installs that same file. If an office still has a
32-bit-only phone (the installer says "App not installed" / "package appears to be invalid"), publish the universal
APK instead. The debug and release builds leave several GB in `build/`: run `flutter clean` afterwards when disk space
is short.

Without `android/key.properties` the build prints a WARNING and signs with the debug key. That APK is only
for testing. Never give it to users: an update signed with the real key cannot install over it.

## Release signing (one time)

1. Create the keystore **outside the repository** (it asks for a password and your name/office):

   ```sh
   mkdir -p ~/bbs-keys
   keytool -genkeypair -v -keystore ~/bbs-keys/bbs-meeting-upload.jks \
     -storetype JKS -keyalg RSA -keysize 4096 -validity 10000 -alias bbs-meeting
   ```

2. Create `mobile/android/key.properties` (git-ignored, never commit it):

   ```properties
   storeFile=~/bbs-keys/bbs-meeting-upload.jks
   storePassword=<the keystore password>
   keyAlias=bbs-meeting
   keyPassword=<the key password>
   ```

3. Build: `flutter build apk --release --target-platform android-arm64`. The warning is gone when the key is used.

> **BACK UP THE KEYSTORE AND ITS PASSWORDS NOW** — and `android/app/google-services.json` with them (v1.26) (for example an encrypted USB drive kept in the office safe,
> plus a second copy elsewhere). Android installs an update only if it is signed with the **same key**.
> If the `.jks` file or its password is lost, no future version can install over the installed app. Every
> user would have to uninstall the app (losing their login) and install a new one.

## Bump the version

In `pubspec.yaml`:

```yaml
version: 1.2.0+3      # <versionName>+<versionCode>  (v1.27: notice scan)
```

- `versionName` (`1.0.1`) is shown to users and in the user agent (`BBSMeetingApp/1.0.1`).
- `versionCode` (`2`) is a whole number that **must grow by at least 1 for every APK** you release.
  The update check compares this number.

## Moving to the domain (real certificate)

The values are set at build time with `--dart-define`; no code change is needed:

```sh
flutter build apk --release \
  --dart-define=BASE_URL=https://meeting.example.gov.bd \
  --dart-define=ALLOWED_HOSTS=meeting.example.gov.bd \
  --dart-define=PINNED_CERT_SHA256=
```

- The host of `BASE_URL` must always be in `ALLOWED_HOSTS` (otherwise the website opens outside the app).
- A certificate that Android already trusts (a real certificate) works without any pin. The pin is only used
  for certificates Android does not trust, like the self-signed test certificate. An empty
  `PINNED_CERT_SHA256` means: trust only what Android trusts.
- Several pins are allowed, comma-separated (for example the old and the new certificate during a change).
  `:` and `-` are ignored and case does not matter.
- Fingerprint of a certificate file (`.crt`/`.pem`):
  `openssl x509 -in server.crt -noout -fingerprint -sha256`
- **When the self-signed test certificate is renewed, its fingerprint changes.** Build a new APK with the new
  pin (or both pins) **before** you replace the certificate on the server. Otherwise the app shows
  "নিরাপদ সংযোগ যাচাই করা যায়নি".

## How downloads and file viewing work

The website saves every file the same way (`saveBlob()` in `frontend/lib/api.ts`): it fetches the file with the
login session and clicks a `blob:` link. The file viewer panel calls `window.open(blob:…)` ("নতুন ট্যাবে খুলুন")
because Android WebView cannot show PDFs inline. A small script (`lib/bridge/file_save_handler.dart`) catches both.

- The website's CSP (`connect-src 'self'`) forbids `fetch(blob:)`. The script therefore keeps every Blob the page
  creates (`URL.createObjectURL`) and reads it with `FileReader`, which the CSP does not cover. A revoked URL keeps
  its Blob for one more minute.
- `<a download>` click (also `a.click()` on a link that is not in the page) → **save**: Downloads (MediaStore) and
  "ডাউনলোড সম্পন্ন" with "খুলুন". If no app can open it: "ফাইলটি খোলার মতো অ্যাপ ফোনে নেই".
- `window.open(blob:)` → **view**: PDFs open in the in-app viewer (`lib/screens/file_viewer_screen.dart`, pdfrx:
  page scroll and pinch zoom), JPEG/PNG in an image viewer. The app bar has the file name, the back arrow (back to the
  same website page), "ডাউনলোড" and "শেয়ার". Other types are saved instead.
- Every failure ends in "ডাউনলোড করা যায়নি" (download) or "ফাইলটি দেখানো যায়নি" with "আবার চেষ্টা করুন" (viewer).
  Exception: a view request from the website's `openInAppViewer` (`fallback: true`) that the app refuses shows no
  message, because the website then opens its own panel.
- The script is injected at document start and checked again after every page load (`onLoadStop`).

Plain `https` download links (none today) are downloaded in Dart with the WebView's cookies and the pinned client.

### Debugging (debug builds only)

- Every step logs a line with `[BBS]` (hook installed, click / `window.open`, bytes received, saved URI, viewer
  opened, errors): `adb logcat -s flutter | grep BBS`. The page's console lines (`[bbs-hook] …`) appear there too.
- WebView remote debugging is on: open `chrome://inspect` in Chrome on the computer.

## Update check

On start, and on resume at most once every 6 hours, the app calls `GET {BASE_URL}/api/v1/app/android-version`
(server side: `backend/src/modules/app-release/`, v1.25 part 2). Example answer:

```json
{ "versionCode": 2, "versionName": "1.0.1", "apkUrl": "/api/v1/app/android.apk",
  "minSupportedVersionCode": 1, "notes": "...", "apkSize": 18874368 }
```

How to publish a new APK on the server: DEPLOY.md, "B14. নতুন APK প্রকাশ" (`deploy/windows/publish-apk.ps1`).

`apkUrl` is a relative path: the app resolves it against the `BASE_URL` it is using (a LAN build downloads from the
LAN address, no hairpin NAT). An absolute URL is also accepted. The result must be `https` on an allowed host, otherwise
it is ignored.
A 404 or any other failure is ignored silently.

## Push notifications (v1.26)

Firebase Cloud Messaging; server side in `backend/src/modules/push/` (SPEC.md §6.5, §15).

- **`android/app/google-services.json`** (Firebase console → Project settings → Your apps → Android app
  `bd.gov.bbs.bbs_meeting`) must be in place to build. It is **git-ignored**: never commit it. Back it up together with
  the keystore; it can also be downloaded again from the Firebase console. The Google services Gradle plugin reads it.
- Code: `lib/push/push_service.dart` (init, permission, registration, display, taps), `lib/push/push_rules.dart` (pure
  rules, `test/push_rules_test.dart`), `lib/push/push_state.dart` (app-private `push_state.json`),
  `lib/bridge/push_token_handler.dart` (`getPushToken` for the website's logout).
- Flow: after a logged-in page, the app asks once ("সভার আমন্ত্রণ ও পরিবর্তনের খবর ফোনে পেতে বিজ্ঞপ্তির অনুমতি দিন" →
  "অনুমতি দিন" / "পরে"; Android 13+ only, never again). With permission it sends its token to
  `POST /api/v1/devices` (pinned client, WebView cookies, `Origin` = BASE_URL) — at most once a day unless the token
  changes. Tap → `data.url` in the WebView (paths on BASE_URL, absolute URLs only on ALLOWED_HOSTS).
- Channel `meetings` "সভার বিজ্ঞপ্তি" (high). Status-bar icon `ic_stat_bbs` (white, the logo's pie chart); after a logo
  change: `python3 tool/make_notification_icon.py` (needs Pillow).
- The plugins need `compileSdk` 37 and core library desugaring (`android/app/build.gradle.kts`); targetSdk is unchanged.
- **Test on the emulator** (an image *with Google Play / Google APIs*): run the debug app, log in, allow notifications,
  then the user menu → "পরীক্ষামূলক বিজ্ঞপ্তি পাঠান" (needs push enabled on that backend). Or Firebase console →
  Messaging → "Send test message" with the emulator's own token — never to real users. The token is never logged; in
  a debug build read it in the WebView console (Chrome → `chrome://inspect`):
  `await window.flutter_inappwebview.callHandler('getPushToken')`. (That call also resets the daily throttle, like a
  logout, so the next page registers again.)

## Notice scan (v1.27)

The meeting form's notice field shows "ক্যামেরা দিয়ে স্ক্যান করুন" inside the app (1.2.0 and later). It calls the bridge
handler `scanNotice` (`lib/bridge/scan_notice_handler.dart`), which opens the **Google Play services document
scanner** (`google_mlkit_document_scanner` 0.7.2): automatic edges, crop, deskew, up to 10 pages. The app itself needs
no CAMERA permission (the scanner screen belongs to Google Play services).

- One page → JPEG, several pages → one PDF (one JPEG per page). Pages are re-encoded natively until the file is under
  5 MB: 3508 px long side (≈ 300 DPI A4) first, at worst 2339 px (≈ 200 DPI) — `lib/scan/scan_rules.dart`.
- The website then treats the file like a chosen one: "নোটিশ থেকে পূরণ করুন", upload when the meeting is saved.
- Code: `lib/scan/scan_service.dart` (scanner + size steps), `lib/scan/scan_rules.dart` (pure: levels, PDF builder,
  bridge payloads; `test/scan_rules_test.dart`), `MainActivity.kt` (`encodeJpeg`).

**Test on the emulator:** use an image **with Google Play** (Play Store icon in the AVD list) and sign in to a Google
account on it once, so Play services can download the scanner module. Extended controls → Camera: set the back camera
to *VirtualScene* (or *Webcam0* and hold a printed notice to the laptop camera). Run the debug app, log in as an
organiser → "নতুন সভা" → "ক্যামেরা দিয়ে স্ক্যান করুন" → take 1 page (JPEG) and then 2–3 pages (PDF) → the file name
`notice-scan-….jpg/.pdf` appears in the field → "নোটিশ থেকে পূরণ করুন". Close the scanner once: nothing happens.
An emulator without Google Play shows "স্ক্যান করা যায়নি…".

**Test on a phone:** install the debug or release APK (1.2.0+3), make sure Google Play services is up to date, scan a
printed test notice in normal room light. The size steps are visible in `flutter logs` of a debug build
(`[BBS] scan: 3508px q85 → … bytes`).

## Offline meeting view (v1.27)

When the website cannot load, the screen "ইন্টারনেট সংযোগ নেই" shows **"সংরক্ষিত সভা দেখুন"** if the phone has a copy.

- **What is stored:** only the user's own meetings from 7 days ago to 30 days ahead — title, date, time, venue, status,
  chair, organiser, members (name + designation), agenda (short), plus whose copy it is (`userId`) and when it was
  fetched. No phone numbers, emails, notices, attachments or minutes.
- **Where:** one file, `offline_meetings.json`, in the app's private folder (`/data/data/bd.gov.bbs.bbs_meeting/files/`).
  Other apps cannot read it; it is not backed up or transferred.
- **When:** fetched after login and on logged-in pages (at most every 15 minutes) and when the app comes back to the
  front. Deleted when the login page is shown, on logout, and when a different user logs in.
- Code: `lib/offline/offline_sync.dart` (fetch / delete), `offline_store.dart` (the file), `offline_models.dart`,
  `offline_format.dart` (Bangla dates like the website), `offline_rules.dart`; screens in
  `lib/screens/offline_meetings_screen.dart`; tests in `test/offline_test.dart`.

**Test offline on the emulator:**
1. Run the debug app (`flutter run`), log in as an officer who has meetings this week, open the dashboard and wait a few
   seconds (`flutter logs` shows `[BBS] offline sync: HTTP 200` and `… meeting(s) stored`).
2. Turn on airplane mode (swipe down → Airplane mode, or `adb shell cmd connectivity airplane-mode enable`).
3. Pull down to refresh the page (or reopen the app): "ইন্টারনেট সংযোগ নেই" appears with "সংরক্ষিত সভা দেখুন".
4. Open it: the banner "অফলাইন — শেষ হালনাগাদ: …", the days ("আজ", "আগামীকাল", dates), tap a meeting for the details.
5. Pull down or tap "আবার চেষ্টা করুন": still offline → "এখনও ইন্টারনেট সংযোগ নেই".
6. Turn airplane mode off (`adb shell cmd connectivity airplane-mode disable`): the screens close by themselves and the
   website loads again.
7. Log out, then turn airplane mode on again: the offline screen has no "সংরক্ষিত সভা দেখুন" (the copy was deleted).
   Check the file is gone: `adb shell run-as bd.gov.bbs.bbs_meeting ls files/` (debug build only).

## Icon and splash

Generated from the website logo (`frontend/public/brand/bbs-logo.png`, copied to `tool/brand/`). After changing
the logo:

```sh
dart run flutter_launcher_icons
dart run flutter_native_splash:create
```
