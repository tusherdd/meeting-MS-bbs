import 'dart:io';

import '../navigation/url_policy.dart';
import 'cert_pin.dart';

/// The one HttpClient for every request made from Dart (downloads, update
/// check). Certificates Android trusts work as usual; for any other
/// certificate the same pin check as the WebView decides. Never accepts all
/// certificates.
class PinnedHttp {
  PinnedHttp._();

  static final HttpClient client = HttpClient()
    ..connectionTimeout = const Duration(seconds: 20)
    ..idleTimeout = const Duration(seconds: 15)
    ..badCertificateCallback = (X509Certificate cert, String host, int port) =>
        isTrustedCert(host, cert.der);

  /// Sets the User-Agent used for Dart requests (same as the WebView's).
  static set userAgent(String value) => client.userAgent = value;

  /// GET [url] on an allowed https host. Redirects are not followed, so a
  /// response can never come from another host.
  static Future<HttpClientResponse> get(
    Uri url, {
    Map<String, String> headers = const {},
    Duration timeout = const Duration(seconds: 30),
  }) async {
    if (!isAppUrl(url)) {
      throw ArgumentError('URL is not on an allowed https host');
    }
    final request = await client.getUrl(url).timeout(timeout);
    request.followRedirects = false;
    headers.forEach(request.headers.set);
    return request.close().timeout(timeout);
  }
}
