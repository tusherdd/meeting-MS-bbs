import 'dart:typed_data';

import 'package:crypto/crypto.dart';

import '../config.dart';

/// "3B:D7-88 db…" → "3bd788db…" (lower case, without ':', '-' and spaces).
String normalizeFingerprint(String value) =>
    value.replaceAll(RegExp(r'[:\-\s]'), '').toLowerCase();

final RegExp _sha256Hex = RegExp(r'^[0-9a-f]{64}$');

/// Security-critical: decides whether a certificate that Android does NOT
/// trust by itself may still be accepted.
///
/// True only when [host] is one of the allowed hosts AND the SHA-256 of the
/// leaf certificate [der] equals one of the pinned fingerprints. Everything
/// else (unknown host, empty certificate, no pins, malformed pins) is false.
///
/// [allowedHosts] and [pins] default to [AppConfig]; tests pass their own.
bool isTrustedCert(
  String host,
  Uint8List der, {
  Set<String>? allowedHosts,
  List<String>? pins,
}) {
  final hosts = (allowedHosts ?? AppConfig.allowedHosts)
      .map((h) => h.trim().toLowerCase())
      .toSet();
  final normalizedHost = host.trim().toLowerCase();
  if (normalizedHost.isEmpty || !hosts.contains(normalizedHost)) return false;
  if (der.isEmpty) return false;

  final actual = sha256.convert(der).toString();
  for (final pin in pins ?? AppConfig.pinnedCertSha256) {
    final expected = normalizeFingerprint(pin);
    if (_sha256Hex.hasMatch(expected) && expected == actual) return true;
  }
  return false;
}
