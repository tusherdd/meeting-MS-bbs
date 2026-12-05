import 'package:flutter/foundation.dart';

/// Debug-only log line with the "[BBS]" prefix (`flutter logs` / `adb logcat`).
/// Never logs in release builds; never pass cookies, tokens or file contents.
void bbsLog(String message) {
  if (kDebugMode) debugPrint('[BBS] $message');
}

/// "blob:https://host/…" → "blob", "https://host/a/b?x" → "https host/a/b"
/// (no query string: it could carry ids the log does not need).
String describeUrl(Uri? uri) {
  if (uri == null) return 'null';
  final scheme = uri.scheme.toLowerCase();
  if (scheme == 'blob' || scheme == 'data') return scheme;
  return '$scheme ${uri.host}${uri.path}';
}
