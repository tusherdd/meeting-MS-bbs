import '../config.dart';

/// What to do with a URL the WebView wants to open in its main frame.
enum UrlAction {
  /// https on an allowed host: open inside the app.
  inApp,

  /// blob: / data: — a file made by the page; hand it to the download bridge.
  pageFile,

  /// Any other host or scheme (mailto:, tel:, whatsapp:, …): open outside.
  external,

  /// Never open (javascript:, file:, content:, plain http to our hosts, …).
  block,
}

const Set<String> _blockedSchemes = {
  'javascript',
  'file',
  'content',
  'intent',
  'chrome',
  'about',
};

/// Pure decision used by the navigation, window and download handlers.
UrlAction decideUrl(Uri uri, {Set<String>? allowedHosts}) {
  final hosts = allowedHosts ?? AppConfig.allowedHosts;
  final scheme = uri.scheme.toLowerCase();
  final host = uri.host.toLowerCase();

  if (scheme == 'https' && hosts.contains(host)) return UrlAction.inApp;
  if (scheme == 'blob' || scheme == 'data') return UrlAction.pageFile;
  // Our own server over plain http is never opened (not in the app, not outside).
  if (scheme == 'http' && hosts.contains(host)) return UrlAction.block;
  if (scheme.isEmpty || _blockedSchemes.contains(scheme)) return UrlAction.block;
  return UrlAction.external;
}

/// True for https URLs on an allowed host (used for Dart requests).
bool isAppUrl(Uri? uri, {Set<String>? allowedHosts}) =>
    uri != null && decideUrl(uri, allowedHosts: allowedHosts) == UrlAction.inApp;

/// Origins for the injected JS (Android origin rules need the port when it is
/// not the default one).
Set<String> allowedOrigins() {
  final port = AppConfig.baseUri.hasPort ? AppConfig.baseUri.port : 443;
  return {
    for (final host in AppConfig.allowedHosts) ...{
      'https://$host',
      if (port != 443) 'https://$host:$port',
    },
  };
}
