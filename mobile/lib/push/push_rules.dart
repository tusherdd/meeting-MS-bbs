/// v1.26 (SPEC.md §15): pure push rules — no Flutter, no Firebase, unit-tested.
library;

import '../config.dart';
import '../navigation/url_policy.dart';

/// The app registers its token again at most once in this interval, unless the token changed.
const Duration pushRegisterInterval = Duration(days: 1);

/// Website pages without a login (frontend/app/(public)). No registration, no permission dialog.
const Set<String> publicPaths = {
  '/login',
  '/forgot-password',
  '/reset-password',
  '/set-password',
  '/verify-email',
  '/app',
};

/// What a loaded page means for push.
enum PageKind {
  /// The login page: whoever logs in next may be another user, so register again afterwards.
  login,

  /// Another page without a login (or the "/" redirect): nothing to do.
  public,

  /// A page of the logged-in website: register if due.
  app,
}

PageKind pageKindOf(Uri url) {
  final path = url.path.isEmpty ? '/' : url.path.toLowerCase();
  final trimmed = path.length > 1 && path.endsWith('/') ? path.substring(0, path.length - 1) : path;
  if (trimmed == '/login') return PageKind.login;
  if (trimmed == '/' || publicPaths.contains(trimmed)) return PageKind.public;
  return PageKind.app;
}

/// True when [token] must be sent to POST /api/v1/devices now: never sent, another token than the
/// last one sent, or the last successful registration is at least [pushRegisterInterval] old.
bool registrationDue({
  required String token,
  required DateTime now,
  String? lastToken,
  DateTime? lastRegisteredAt,
}) {
  if (lastToken == null || lastRegisteredAt == null) return true;
  if (lastToken != token) return true;
  if (lastRegisteredAt.isAfter(now)) return true; // clock moved back: be safe
  return now.difference(lastRegisteredAt) >= pushRegisterInterval;
}

/// Where a tap on a notification goes, from its `data.url`:
/// - a path such as `/meetings/<id>` → resolved against BASE_URL;
/// - an absolute URL only when it is https on an ALLOWED_HOSTS host;
/// - anything else (other hosts, `//host/…`, other schemes, empty) → null (open BASE_URL).
Uri? notificationTarget(String? raw, {Uri? base, Set<String>? allowedHosts}) {
  final value = raw?.trim() ?? '';
  if (value.isEmpty || value.contains('\\')) return null;
  final Uri parsed;
  try {
    parsed = Uri.parse(value);
  } on FormatException {
    return null;
  }
  final hosts = allowedHosts ?? AppConfig.allowedHosts;
  if (!parsed.hasScheme) {
    // Only a plain path: "//evil.example/x" has an authority and is refused.
    if (parsed.hasAuthority || !value.startsWith('/')) return null;
    final resolved = (base ?? AppConfig.baseUri).resolveUri(parsed);
    return isAppUrl(resolved, allowedHosts: hosts) ? resolved : null;
  }
  return isAppUrl(parsed, allowedHosts: hosts) ? parsed : null;
}
