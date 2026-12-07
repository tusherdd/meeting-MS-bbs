import 'package:bbs_meeting/push/push_rules.dart';
import 'package:flutter_test/flutter_test.dart';

final Uri base = Uri.parse('https://bbs.example:8443');
const Set<String> hosts = {'bbs.example', '10.0.0.5'};

Uri? target(String? raw) => notificationTarget(raw, base: base, allowedHosts: hosts);

void main() {
  group('notificationTarget (tap → URL)', () {
    test('a website path opens on BASE_URL (port kept, query kept)', () {
      expect(target('/meetings/abc'), Uri.parse('https://bbs.example:8443/meetings/abc'));
      expect(
        target('/meetings/abc/decision?tab=1'),
        Uri.parse('https://bbs.example:8443/meetings/abc/decision?tab=1'),
      );
      expect(target('  /notifications  '), Uri.parse('https://bbs.example:8443/notifications'));
    });

    test('absolute https URLs only on ALLOWED_HOSTS', () {
      expect(target('https://10.0.0.5/meetings/1'), Uri.parse('https://10.0.0.5/meetings/1'));
      expect(target('https://BBS.example:8443/x'), isNotNull);
      expect(target('https://evil.example/meetings/1'), isNull);
      expect(target('http://bbs.example/meetings/1'), isNull); // never plain http
    });

    test('protocol-relative, other schemes, relative without slash, junk → null', () {
      for (final raw in [
        '//evil.example/meetings/1',
        '/\\evil.example',
        'javascript:alert(1)',
        'intent://x#Intent;end',
        'file:///data/x',
        'data:text/html,hi',
        'mailto:a@b.example',
        'meetings/1',
        '',
        '   ',
        null,
        'https://[::1',
      ]) {
        expect(target(raw), isNull, reason: '$raw');
      }
    });

    test('a path cannot climb to another host', () {
      expect(target('/../../meetings'), Uri.parse('https://bbs.example:8443/meetings'));
    });
  });

  group('registrationDue (at most once a day unless the token changes)', () {
    final now = DateTime.utc(2026, 12, 7, 10);

    test('never registered → due', () {
      expect(registrationDue(token: 't1', now: now), isTrue);
      expect(registrationDue(token: 't1', now: now, lastToken: 't1'), isTrue);
    });

    test('same token within a day → not due', () {
      for (final age in [
        Duration.zero,
        const Duration(hours: 1),
        const Duration(hours: 23, minutes: 59),
      ]) {
        expect(
          registrationDue(
            token: 't1',
            now: now,
            lastToken: 't1',
            lastRegisteredAt: now.subtract(age),
          ),
          isFalse,
          reason: '$age',
        );
      }
    });

    test('a day or more → due again', () {
      expect(
        registrationDue(
          token: 't1',
          now: now,
          lastToken: 't1',
          lastRegisteredAt: now.subtract(pushRegisterInterval),
        ),
        isTrue,
      );
    });

    test('a new token → due at once', () {
      expect(
        registrationDue(
          token: 't2',
          now: now,
          lastToken: 't1',
          lastRegisteredAt: now.subtract(const Duration(minutes: 1)),
        ),
        isTrue,
      );
    });

    test('clock moved back → due (safe side)', () {
      expect(
        registrationDue(
          token: 't1',
          now: now,
          lastToken: 't1',
          lastRegisteredAt: now.add(const Duration(hours: 2)),
        ),
        isTrue,
      );
    });
  });

  group('pageKindOf', () {
    test('login page, other public pages, app pages', () {
      expect(pageKindOf(Uri.parse('https://bbs.example/login')), PageKind.login);
      expect(pageKindOf(Uri.parse('https://bbs.example/login/?next=/x')), PageKind.login);
      for (final path in [
        '/',
        '',
        '/forgot-password',
        '/reset-password',
        '/set-password',
        '/verify-email',
        '/app',
      ]) {
        expect(pageKindOf(Uri.parse('https://bbs.example$path')), PageKind.public, reason: path);
      }
      for (final path in ['/dashboard', '/meetings/1', '/notifications', '/profile']) {
        expect(pageKindOf(Uri.parse('https://bbs.example$path')), PageKind.app, reason: path);
      }
    });
  });
}
