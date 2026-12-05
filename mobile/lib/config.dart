/// App configuration. Every value can be overridden at build time with
/// `--dart-define=NAME=value` (see mobile/README.md).
library;

class AppConfig {
  AppConfig._();

  /// The website the app shows. Its host must also be in [allowedHosts].
  static const String baseUrl = String.fromEnvironment(
    'BASE_URL',
    defaultValue: 'https://203.112.218.75:8443',
  );

  static const String _allowedHostsRaw = String.fromEnvironment(
    'ALLOWED_HOSTS',
    defaultValue: '203.112.218.75,192.168.218.197',
  );

  /// SHA-256 fingerprints of the server's leaf certificate (comma-separated).
  /// Used only when Android itself does not trust the certificate (self-signed
  /// test server). An empty value means: system trust only.
  static const String _pinsRaw = String.fromEnvironment(
    'PINNED_CERT_SHA256',
    defaultValue:
        '3B:D7:88:DB:46:D9:EF:FB:65:EE:8E:ED:4F:93:5A:0B:43:95:26:36:A0:9F:EA:CD:7F:07:8C:34:6E:63:D0:0D',
  );

  /// Hosts that open inside the app (lower case, without port).
  static final Set<String> allowedHosts = parseHostList(_allowedHostsRaw);

  /// Pinned certificate fingerprints as given (normalised when compared).
  static final List<String> pinnedCertSha256 = parsePinList(_pinsRaw);

  static final Uri baseUri = Uri.parse(baseUrl);

  /// Update information endpoint (backend AppReleaseController, v1.25 part 2).
  static const String updatePath = '/api/v1/app/android-version';

  /// On resume the update check runs at most once in this interval.
  static const Duration updateCheckInterval = Duration(hours: 6);

  /// Appended to the WebView's default user agent: ` BBSMeetingApp/<versionName>`.
  static const String userAgentProduct = 'BBSMeetingApp';
}

/// "a.example, B.example ," → {"a.example", "b.example"}.
Set<String> parseHostList(String raw) => raw
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .where((h) => h.isNotEmpty)
    .toSet();

/// Comma-separated fingerprints → non-empty trimmed entries.
List<String> parsePinList(String raw) =>
    raw.split(',').map((p) => p.trim()).where((p) => p.isNotEmpty).toList();
