import 'dart:typed_data';

import 'package:bbs_meeting/security/cert_pin.dart';
import 'package:crypto/crypto.dart';
import 'package:flutter_test/flutter_test.dart';

void main() {
  // Any bytes stand in for a DER certificate: only their SHA-256 matters.
  final der = Uint8List.fromList(List<int>.generate(512, (i) => (i * 7) % 256));
  final otherDer = Uint8List.fromList(List<int>.generate(512, (i) => (i * 11) % 256));
  final hex = sha256.convert(der).toString(); // lower case, no separators
  const hosts = {'203.112.218.75', '192.168.218.197'};

  String colonUpper(String h) => [
    for (var i = 0; i < h.length; i += 2) h.substring(i, i + 2),
  ].join(':').toUpperCase();

  bool check(String host, Uint8List bytes, List<String> pins) =>
      isTrustedCert(host, bytes, allowedHosts: hosts, pins: pins);

  group('isTrustedCert', () {
    test('match: allowed host and pinned fingerprint', () {
      expect(check('203.112.218.75', der, [hex]), isTrue);
      expect(check('192.168.218.197', der, [hex]), isTrue);
    });

    test('mismatch: other certificate', () {
      expect(check('203.112.218.75', otherDer, [hex]), isFalse);
    });

    test('wrong host: correct certificate on a host that is not allowed', () {
      expect(check('203.112.218.76', der, [hex]), isFalse);
      expect(check('evil.example', der, [hex]), isFalse);
      expect(check('', der, [hex]), isFalse);
    });

    test('host comparison ignores case and surrounding spaces', () {
      expect(
        isTrustedCert(' BBS.Example.GOV.BD ', der, allowedHosts: {'bbs.example.gov.bd'}, pins: [hex]),
        isTrue,
      );
    });

    test('formatting variants: upper case with colons', () {
      expect(check('203.112.218.75', der, [colonUpper(hex)]), isTrue);
    });

    test('formatting variants: dashes, mixed case, spaces', () {
      final dashed = colonUpper(hex).replaceAll(':', '-');
      expect(check('203.112.218.75', der, [dashed]), isTrue);
      final mixed = colonUpper(hex).toLowerCase().replaceFirst('a', 'A');
      expect(check('203.112.218.75', der, [' $mixed ']), isTrue);
    });

    test('one of several pins matches', () {
      final other = sha256.convert(otherDer).toString();
      expect(check('203.112.218.75', der, [other, colonUpper(hex)]), isTrue);
    });

    test('no pins, empty certificate or malformed pins never trust', () {
      expect(check('203.112.218.75', der, const []), isFalse);
      expect(check('203.112.218.75', Uint8List(0), [hex]), isFalse);
      expect(check('203.112.218.75', der, [hex.substring(0, 62)]), isFalse);
      expect(check('203.112.218.75', der, ['${hex}00']), isFalse);
      expect(check('203.112.218.75', der, ['']), isFalse);
    });

    test('normalizeFingerprint removes separators and lowers case', () {
      expect(normalizeFingerprint('3B:D7-88 DB'), '3bd788db');
    });
  });
}
