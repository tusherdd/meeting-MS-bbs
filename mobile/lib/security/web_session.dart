import 'dart:io';

import 'package:flutter_inappwebview/flutter_inappwebview.dart';

import '../config.dart';

/// The WebView's cookies for [url] and the website's origin (the backend's CSRF rule), for Dart
/// requests made on the logged-in user's behalf with the pinned client (push registration v1.26,
/// offline meetings v1.27). The cookies are never logged.
Future<Map<String, String>> webSessionHeaders(Uri url) async {
  final cookies = await CookieManager.instance().getCookies(url: WebUri.uri(url));
  final header = cookies.where((c) => c.name.isNotEmpty).map((c) => '${c.name}=${c.value}').join('; ');
  return {
    if (header.isNotEmpty) HttpHeaders.cookieHeader: header,
    'Origin': AppConfig.baseUri.origin,
  };
}
