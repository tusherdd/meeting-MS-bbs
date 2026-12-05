# BBS সভা — Android app (v1.25)

The app is a thin Flutter shell around the **live website**. It shows the website in a WebView, so every
website change appears in the app without a new APK. Website features are never re-built in Flutter.

What the app adds around the website:
- certificate pinning for the self-signed test server (`lib/security/`)
- downloads and uploads that work inside a WebView (`lib/downloads/`, `lib/bridge/`)
- back button, pull-to-refresh, the offline screen and the update check (`lib/update/`)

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
| `lib/downloads/` | save to Downloads, open a downloaded file |
| `lib/update/` | update check and APK install |
| `lib/screens/` | the WebView shell and the Bangla status screens |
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

```sh
cd mobile
flutter build apk --release
```

The APK file is created at:

```
mobile/build/app/outputs/flutter-apk/app-release.apk
```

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

3. Build: `flutter build apk --release`. The warning is gone when the key is used.

> **BACK UP THE KEYSTORE AND ITS PASSWORDS NOW** (for example an encrypted USB drive kept in the office safe,
> plus a second copy elsewhere). Android installs an update only if it is signed with the **same key**.
> If the `.jks` file or its password is lost, no future version can install over the installed app. Every
> user would have to uninstall the app (losing their login) and install a new one.

## Bump the version

In `pubspec.yaml`:

```yaml
version: 1.0.1+2      # <versionName>+<versionCode>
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

## How downloads work

The website saves every file the same way (`saveBlob()` in `frontend/lib/api.ts`): it fetches the file with the
login session and clicks a `blob:` link. The file viewer also calls `window.open(blob:…)` because Android WebView
cannot show PDFs inline. A small script (`lib/bridge/file_save_handler.dart`) catches both, reads the file inside
the page and sends it to Dart. Dart saves it to **Downloads** and shows "ডাউনলোড সম্পন্ন" with "খুলুন".
Plain `https` download links (none today) are downloaded in Dart with the WebView's cookies and the pinned client.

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

## Icon and splash

Generated from the website logo (`frontend/public/brand/bbs-logo.png`, copied to `tool/brand/`). After changing
the logo:

```sh
dart run flutter_launcher_icons
dart run flutter_native_splash:create
```
