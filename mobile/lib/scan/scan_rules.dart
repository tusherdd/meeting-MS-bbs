/// v1.27 part B (SPEC.md §15): pure rules of the notice scan (unit-tested).
///
/// One scanned page → one JPEG; several pages → one PDF whose pages are the
/// JPEGs (DCTDecode, no re-compression). The backend OCR reads JPEGs directly
/// and takes the largest image of each PDF page (frontend → POST
/// /meetings/notice-extract), so this is exactly what it handles best.
library;

import 'dart:convert';
import 'dart:typed_data';

/// The website's and the backend's upload limit is 5 MB (5 × 1024 × 1024).
/// The scan stays a little below it (PDF overhead, base64 in the bridge is not counted).
const int scanBudgetBytes = 5000000;

/// The scanner's page limit (owner request: up to 10 pages).
const int scanPageLimit = 10;

/// One JPEG re-encoding step: the page's long side in pixels and the JPEG quality.
class ScanLevel {
  const ScanLevel(this.maxLongSide, this.quality);
  final int maxLongSide;
  final int quality;

  @override
  String toString() => '${maxLongSide}px q$quality';
}

/// Tried in order until the result fits [scanBudgetBytes]. A4 is 8.27 × 11.69 in:
/// 3508 px long side ≈ 300 DPI (the backend OCR uses at most 2480 px width = 300 DPI),
/// 2339 px ≈ 200 DPI, the lowest level the OCR is still good with.
const List<ScanLevel> scanLevels = [
  ScanLevel(3508, 85),
  ScanLevel(3000, 80),
  ScanLevel(2480, 75),
  ScanLevel(2339, 65),
];

/// Width, height and colour components of a JPEG (from its SOF marker).
class JpegInfo {
  const JpegInfo(this.width, this.height, this.components);
  final int width;
  final int height;

  /// 1 = gray, 3 = YCbCr/RGB, 4 = CMYK.
  final int components;
}

/// Reads the frame header of a baseline / progressive JPEG; null when the bytes
/// are not a JPEG or the header is broken.
JpegInfo? jpegInfo(Uint8List bytes) {
  if (bytes.length < 4 || bytes[0] != 0xFF || bytes[1] != 0xD8) return null;
  var i = 2;
  while (i + 3 < bytes.length) {
    if (bytes[i] != 0xFF) return null;
    // Fill bytes: any number of 0xFF before a marker.
    while (i < bytes.length && bytes[i] == 0xFF) {
      i++;
    }
    if (i >= bytes.length) return null;
    final marker = bytes[i];
    i++;
    // Markers without a length: RST0-7, SOI, EOI, TEM.
    if ((marker >= 0xD0 && marker <= 0xD9) || marker == 0x01) continue;
    if (i + 1 >= bytes.length) return null;
    final length = (bytes[i] << 8) | bytes[i + 1];
    if (length < 2) return null;
    final isFrame = marker >= 0xC0 && marker <= 0xCF && marker != 0xC4 && marker != 0xC8 && marker != 0xCC;
    if (isFrame) {
      if (i + 7 >= bytes.length) return null;
      final height = (bytes[i + 3] << 8) | bytes[i + 4];
      final width = (bytes[i + 5] << 8) | bytes[i + 6];
      final components = bytes[i + 7];
      if (width == 0 || height == 0 || components == 0) return null;
      return JpegInfo(width, height, components);
    }
    i += length;
  }
  return null;
}

String _num(double v) => v.toStringAsFixed(2);

/// A PDF with one JPEG per page (no re-compression: the image bytes are the
/// page). Each page is 595.28 pt (A4) wide and as tall as the image's ratio.
/// Throws [ArgumentError] for bytes that are not a JPEG.
Uint8List buildJpegPdf(List<Uint8List> jpegs) {
  if (jpegs.isEmpty) throw ArgumentError('no pages');
  final infos = [
    for (final jpeg in jpegs) jpegInfo(jpeg) ?? (throw ArgumentError('page is not a JPEG')),
  ];

  final out = BytesBuilder(copy: false);
  final offsets = <int>[];
  void add(String s) => out.add(latin1.encode(s));
  void beginObject(int id) {
    offsets.add(out.length);
    add('$id 0 obj\n');
  }

  // Objects: 1 catalog, 2 pages, then per page: page, image, content.
  int pageId(int n) => 3 + n * 3;
  int imageId(int n) => 4 + n * 3;
  int contentId(int n) => 5 + n * 3;

  add('%PDF-1.4\n%âãÏÓ\n');
  beginObject(1);
  add('<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  beginObject(2);
  final kids = [for (var n = 0; n < jpegs.length; n++) '${pageId(n)} 0 R'].join(' ');
  add('<< /Type /Pages /Kids [$kids] /Count ${jpegs.length} >>\nendobj\n');

  for (var n = 0; n < jpegs.length; n++) {
    final info = infos[n];
    const width = 595.28;
    final height = width * info.height / info.width;
    beginObject(pageId(n));
    add('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${_num(width)} ${_num(height)}] '
        '/Resources << /XObject << /Im0 ${imageId(n)} 0 R >> >> '
        '/Contents ${contentId(n)} 0 R >>\nendobj\n');

    final colorSpace = switch (info.components) {
      1 => '/DeviceGray',
      4 => '/DeviceCMYK',
      _ => '/DeviceRGB',
    };
    beginObject(imageId(n));
    add('<< /Type /XObject /Subtype /Image /Width ${info.width} /Height ${info.height} '
        '/ColorSpace $colorSpace /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegs[n].length} >>\n'
        'stream\n');
    out.add(jpegs[n]);
    add('\nendstream\nendobj\n');

    final draw = 'q ${_num(width)} 0 0 ${_num(height)} 0 0 cm /Im0 Do Q';
    beginObject(contentId(n));
    add('<< /Length ${draw.length} >>\nstream\n$draw\nendstream\nendobj\n');
  }

  final xref = out.length;
  final count = offsets.length + 1;
  add('xref\n0 $count\n0000000000 65535 f \n');
  for (final offset in offsets) {
    add('${offset.toString().padLeft(10, '0')} 00000 n \n');
  }
  add('trailer\n<< /Size $count /Root 1 0 R >>\nstartxref\n$xref\n%%EOF\n');
  return out.toBytes();
}

/// "notice-scan-20261210-1435.pdf" (one page: ".jpg"). ASCII only: the backend
/// keeps the name; the website's file check needs the extension.
String scanFileName(DateTime time, {required int pages}) {
  String two(int v) => v.toString().padLeft(2, '0');
  final stamp = '${time.year}${two(time.month)}${two(time.day)}-${two(time.hour)}${two(time.minute)}';
  return 'notice-scan-$stamp.${pages > 1 ? 'pdf' : 'jpg'}';
}

/// What the bridge sends back to the website (frontend/lib/scan-bridge.ts).
Map<String, Object> scanSuccess(Uint8List bytes, {required String fileName, required bool pdf}) => {
  'ok': true,
  'fileName': fileName,
  'mimeType': pdf ? 'application/pdf' : 'image/jpeg',
  'base64': base64Encode(bytes),
};

/// The user closed the scanner.
const Map<String, Object> scanCancelled = {'ok': false, 'cancelled': true};

/// Why a scan gave no file (the website shows one message for all of them).
/// `unavailable`: the Google Play services scanner cannot start on this phone;
/// `too_large`: even the lowest level is over the budget; `busy`: a scan is
/// already open; `failed`: anything else.
Map<String, Object> scanError(String code) => {'ok': false, 'error': code};

/// The plugin reports a closed scanner as an error with this message
/// (google_mlkit_document_scanner 0.7.x, Activity.RESULT_CANCELED).
bool isCancelMessage(String? message) =>
    message != null && message.toLowerCase().contains('cancel');
