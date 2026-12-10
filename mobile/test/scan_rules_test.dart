import 'dart:convert';
import 'dart:typed_data';

import 'package:bbs_meeting/scan/scan_rules.dart';
import 'package:flutter_test/flutter_test.dart';

/// A tiny synthetic JPEG header: SOI, an APP0 segment, SOF0 with the given size
/// and components, EOI. Enough for the parser and the PDF builder (no real image data).
Uint8List fakeJpeg(int width, int height, {int components = 3, bool progressive = false}) {
  final sof = <int>[
    0xFF, progressive ? 0xC2 : 0xC0, 0x00, 8 + components * 3, 8,
    height >> 8, height & 0xFF, width >> 8, width & 0xFF, components,
    for (var c = 0; c < components; c++) ...[c + 1, 0x11, 0],
  ];
  return Uint8List.fromList([
    0xFF, 0xD8,
    0xFF, 0xE0, 0x00, 0x10, ...ascii.encode('JFIF'), 0, 1, 1, 0, 0, 1, 0, 1, 0, 0,
    // Fill bytes before a marker are allowed.
    0xFF, ...sof,
    0xFF, 0xD9,
  ]);
}

void main() {
  group('jpegInfo', () {
    test('reads width, height and components from SOF0 and SOF2', () {
      final info = jpegInfo(fakeJpeg(2480, 3508))!;
      expect([info.width, info.height, info.components], [2480, 3508, 3]);
      final gray = jpegInfo(fakeJpeg(1654, 2339, components: 1, progressive: true))!;
      expect([gray.width, gray.height, gray.components], [1654, 2339, 1]);
    });

    test('null for non-JPEG or broken bytes', () {
      expect(jpegInfo(Uint8List.fromList(ascii.encode('%PDF-1.4'))), isNull);
      expect(jpegInfo(Uint8List.fromList([0xFF, 0xD8, 0xFF])), isNull);
      expect(jpegInfo(Uint8List.fromList([0xFF, 0xD8, 0x00, 0x00, 0x00])), isNull);
      expect(jpegInfo(fakeJpeg(0, 10)), isNull);
    });
  });

  group('buildJpegPdf', () {
    test('one A4-wide page per JPEG, image bytes unchanged, valid xref', () {
      final pages = [fakeJpeg(2480, 3508), fakeJpeg(2480, 3508, components: 1)];
      final pdf = buildJpegPdf(pages);
      final text = latin1.decode(pdf);

      expect(text.startsWith('%PDF-1.4\n'), isTrue);
      expect(text.trimRight().endsWith('%%EOF'), isTrue);
      expect(text, contains('/Count 2'));
      expect('/Type /Page '.allMatches(text).length, 2);
      expect(text, contains('/MediaBox [0 0 595.28 842.03]'));
      expect(text, contains('/Width 2480 /Height 3508 /ColorSpace /DeviceRGB'));
      expect(text, contains('/ColorSpace /DeviceGray'));
      expect('/Filter /DCTDecode'.allMatches(text).length, 2);

      // The JPEG bytes are embedded as they are (no re-compression).
      final first = latin1.decode(pages[0]);
      expect(text, contains(first));

      // Every xref offset points at "<n> 0 obj".
      final xrefAt = int.parse(RegExp(r'startxref\n(\d+)').firstMatch(text)!.group(1)!);
      final lines = text.substring(xrefAt).split('\n');
      expect(lines[0], 'xref');
      final count = int.parse(lines[1].split(' ')[1]);
      expect(count, 1 + 2 + 2 * 3);
      for (var id = 1; id < count; id++) {
        final offset = int.parse(lines[2 + id].substring(0, 10));
        expect(text.startsWith('$id 0 obj', offset), isTrue, reason: 'object $id');
      }
    });

    test('page height follows the image ratio', () {
      final text = latin1.decode(buildJpegPdf([fakeJpeg(1000, 500)]));
      expect(text, contains('/MediaBox [0 0 595.28 297.64]'));
    });

    test('refuses no pages and non-JPEG pages', () {
      expect(() => buildJpegPdf([]), throwsArgumentError);
      expect(() => buildJpegPdf([Uint8List.fromList(ascii.encode('%PDF'))]), throwsArgumentError);
    });
  });

  test('levels: 300 DPI first, never below 200 DPI A4, quality decreasing', () {
    expect(scanLevels.first.maxLongSide, 3508);
    expect(scanLevels.last.maxLongSide, greaterThanOrEqualTo(2339));
    for (var i = 1; i < scanLevels.length; i++) {
      expect(scanLevels[i].maxLongSide, lessThanOrEqualTo(scanLevels[i - 1].maxLongSide));
      expect(scanLevels[i].quality, lessThanOrEqualTo(scanLevels[i - 1].quality));
    }
    expect(scanBudgetBytes, lessThan(5 * 1024 * 1024));
    expect(scanPageLimit, 10);
  });

  test('file name: jpg for one page, pdf for several, ASCII only', () {
    final time = DateTime(2026, 12, 10, 9, 5);
    expect(scanFileName(time, pages: 1), 'notice-scan-20261210-0905.jpg');
    expect(scanFileName(time, pages: 3), 'notice-scan-20261210-0905.pdf');
  });

  test('bridge payloads', () {
    final ok = scanSuccess(Uint8List.fromList([1, 2, 3]), fileName: 'a.pdf', pdf: true);
    expect(ok, {'ok': true, 'fileName': 'a.pdf', 'mimeType': 'application/pdf', 'base64': 'AQID'});
    expect(scanSuccess(Uint8List(1), fileName: 'a.jpg', pdf: false)['mimeType'], 'image/jpeg');
    expect(scanCancelled, {'ok': false, 'cancelled': true});
    expect(scanError('too_large'), {'ok': false, 'error': 'too_large'});
    expect(isCancelMessage('Operation cancelled'), isTrue);
    expect(isCancelMessage('Failed to start document scanner'), isFalse);
    expect(isCancelMessage(null), isFalse);
  });
}
