import 'package:bbs_meeting/update/version_check.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  final base = Uri.parse('https://203.112.218.75:8443');
  const hosts = {'203.112.218.75', '192.168.218.197'};

  AndroidVersionInfo info({int code = 5, int min = 1, String apk = '/downloads/bbs.apk'}) =>
      AndroidVersionInfo.tryParse(
        {
          'versionCode': code,
          'versionName': '1.2.0',
          'apkUrl': apk,
          'minSupportedVersionCode': min,
          'notes': 'নতুন সুবিধা',
        },
        baseUri: base,
        allowedHosts: hosts,
      )!;

  group('decideUpdate', () {
    test('newer build on the server → optional', () {
      expect(decideUpdate(4, info(code: 5, min: 1)), UpdateDecision.optional);
    });

    test('same or older build on the server → none', () {
      expect(decideUpdate(5, info(code: 5)), UpdateDecision.none);
      expect(decideUpdate(6, info(code: 5)), UpdateDecision.none);
    });

    test('own build below the minimum → required', () {
      expect(decideUpdate(2, info(code: 5, min: 3)), UpdateDecision.required);
    });

    test('own build equal to the minimum → optional', () {
      expect(decideUpdate(3, info(code: 5, min: 3)), UpdateDecision.optional);
    });

    test('below the minimum but nothing newer → none (server misconfigured)', () {
      expect(decideUpdate(5, info(code: 5, min: 9)), UpdateDecision.none);
    });
  });

  group('AndroidVersionInfo.tryParse', () {
    test('relative apkUrl is resolved against the base URL', () {
      expect(info().apkUrl.toString(), 'https://203.112.218.75:8443/downloads/bbs.apk');
    });

    test('the server\'s relative path resolves against the BASE_URL in use', () {
      Uri? resolve(String apk, Uri baseUri) => AndroidVersionInfo.tryParse(
        {
          'versionCode': 2,
          'versionName': '1.0.1',
          'apkUrl': apk,
          'minSupportedVersionCode': 1,
          'notes': '',
        },
        baseUri: baseUri,
        allowedHosts: hosts,
      )?.apkUrl;
      // Public address and office LAN: each downloads from its own host (no hairpin NAT).
      expect(
        resolve('/api/v1/app/android.apk', base).toString(),
        'https://203.112.218.75:8443/api/v1/app/android.apk',
      );
      expect(
        resolve('/api/v1/app/android.apk', Uri.parse('https://192.168.218.197:8443')).toString(),
        'https://192.168.218.197:8443/api/v1/app/android.apk',
      );
      // A base URL with a path does not change an absolute path.
      expect(
        resolve('/api/v1/app/android.apk', Uri.parse('https://192.168.218.197:8443/login')).toString(),
        'https://192.168.218.197:8443/api/v1/app/android.apk',
      );
      // Absolute URLs keep working (future use).
      expect(
        resolve('https://192.168.218.197:8443/api/v1/app/android.apk', base).toString(),
        'https://192.168.218.197:8443/api/v1/app/android.apk',
      );
      // Relative path but the BASE_URL host is not allowed → refused.
      expect(resolve('/api/v1/app/android.apk', Uri.parse('https://evil.example')), isNull);
      // Protocol-relative URL to another host → refused.
      expect(resolve('//evil.example/bbs.apk', base), isNull);
    });

    test('APK on another host or over http is refused', () {
      Object? parse(String apk) => AndroidVersionInfo.tryParse(
        {
          'versionCode': 2,
          'versionName': '1.0.1',
          'apkUrl': apk,
          'minSupportedVersionCode': 1,
          'notes': '',
        },
        baseUri: base,
        allowedHosts: hosts,
      );
      expect(parse('https://evil.example/bbs.apk'), isNull);
      expect(parse('http://203.112.218.75:8443/bbs.apk'), isNull);
      expect(parse('https://192.168.218.197:8443/bbs.apk'), isNotNull);
    });

    test('wrong shape → null', () {
      expect(AndroidVersionInfo.tryParse(null, baseUri: base, allowedHosts: hosts), isNull);
      expect(AndroidVersionInfo.tryParse([1], baseUri: base, allowedHosts: hosts), isNull);
      expect(
        AndroidVersionInfo.tryParse(
          {'versionCode': '2', 'versionName': '1', 'apkUrl': '/a.apk', 'minSupportedVersionCode': 1},
          baseUri: base,
          allowedHosts: hosts,
        ),
        isNull,
      );
    });
  });

  group('shouldCheckForUpdate', () {
    final now = DateTime(2026, 12, 5, 12);
    const interval = Duration(hours: 6);

    test('never checked → yes', () {
      expect(shouldCheckForUpdate(null, now, interval), isTrue);
    });

    test('less than 6 hours ago → no', () {
      expect(shouldCheckForUpdate(now.subtract(const Duration(hours: 5, minutes: 59)), now, interval), isFalse);
    });

    test('6 hours or more ago → yes', () {
      expect(shouldCheckForUpdate(now.subtract(interval), now, interval), isTrue);
    });
  });
}
