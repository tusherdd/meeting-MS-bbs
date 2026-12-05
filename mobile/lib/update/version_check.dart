/// Pure logic of the update check (unit-tested).
library;

import '../navigation/url_policy.dart';

/// Body of GET /api/v1/app/android-version.
class AndroidVersionInfo {
  const AndroidVersionInfo({
    required this.versionCode,
    required this.versionName,
    required this.apkUrl,
    required this.minSupportedVersionCode,
    required this.notes,
  });

  final int versionCode;
  final String versionName;

  /// Absolute https URL on an allowed host. The server sends a relative path
  /// ("/api/v1/app/android.apk", hairpin-safe); it is resolved against the
  /// BASE_URL the app is using. An absolute URL is still accepted.
  final Uri apkUrl;
  final int minSupportedVersionCode;
  final String notes;

  /// [baseUri] is the BASE_URL the app is using right now. Null when the JSON
  /// is not the expected shape or the resolved APK URL is not https on an
  /// allowed host (never download an APK from anywhere else).
  static AndroidVersionInfo? tryParse(
    Object? json, {
    required Uri baseUri,
    Set<String>? allowedHosts,
  }) {
    if (json is! Map) return null;
    final code = json['versionCode'];
    final name = json['versionName'];
    final apk = json['apkUrl'];
    final min = json['minSupportedVersionCode'];
    final notes = json['notes'];
    if (code is! int || code <= 0) return null;
    if (name is! String || name.trim().isEmpty || name.length > 40) return null;
    if (apk is! String || apk.trim().isEmpty) return null;
    if (min is! int || min < 0) return null;

    final Uri apkUrl;
    try {
      apkUrl = baseUri.resolve(apk.trim());
    } on FormatException {
      return null;
    }
    if (!isAppUrl(apkUrl, allowedHosts: allowedHosts)) return null;

    return AndroidVersionInfo(
      versionCode: code,
      versionName: name.trim(),
      apkUrl: apkUrl,
      minSupportedVersionCode: min,
      notes: notes is String ? notes.trim() : '',
    );
  }
}

enum UpdateDecision {
  /// No dialog.
  none,

  /// Dialog with "আপডেট করুন" and "পরে".
  optional,

  /// Dialog with "আপডেট করুন" only (own build is below the minimum).
  required,
}

/// A dialog appears only when the server has a newer build; it cannot be
/// dismissed when the own build is below `minSupportedVersionCode`.
UpdateDecision decideUpdate(int ownBuildNumber, AndroidVersionInfo info) {
  if (info.versionCode <= ownBuildNumber) return UpdateDecision.none;
  if (ownBuildNumber < info.minSupportedVersionCode) {
    return UpdateDecision.required;
  }
  return UpdateDecision.optional;
}

/// True when the check may run again (never checked, or [interval] passed).
bool shouldCheckForUpdate(DateTime? lastCheck, DateTime now, Duration interval) =>
    lastCheck == null || now.difference(lastCheck) >= interval;
