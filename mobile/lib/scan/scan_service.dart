import 'dart:io';

import 'package:flutter/services.dart';
import 'package:google_mlkit_document_scanner/google_mlkit_document_scanner.dart';

import '../debug_log.dart';
import 'scan_rules.dart';

/// v1.27 part B (SPEC.md §15): scans a paper notice with the Google Play
/// services document scanner (google_mlkit_document_scanner): edge detection,
/// crop, deskew and several pages happen in the scanner's own screen, which
/// uses the camera itself — this app needs no CAMERA permission.
///
/// The pages come back as JPEG files in the app's cache. Each is re-encoded
/// natively (MainActivity "encodeJpeg": scale to the level's long side, JPEG
/// quality) until the result fits [scanBudgetBytes]; the files are deleted after.
class ScanService {
  ScanService._();
  static final ScanService instance = ScanService._();

  static const MethodChannel _native = MethodChannel('bd.gov.bbs.bbs_meeting/scan');

  bool _busy = false;

  /// The bridge result (see scan_rules.dart): success, cancelled or an error code.
  Future<Map<String, Object>> scan() async {
    if (_busy) return scanError('busy');
    _busy = true;
    final scanner = DocumentScanner(
      options: DocumentScannerOptions(
        documentFormats: const {DocumentFormat.jpeg},
        pageLimit: scanPageLimit,
        mode: ScannerMode.full,
        isGalleryImport: false,
      ),
    );
    List<String> pages = const [];
    try {
      final DocumentScanningResult result;
      try {
        result = await scanner.scanDocument();
      } on PlatformException catch (error) {
        if (isCancelMessage(error.message)) {
          bbsLog('scan: cancelled');
          return scanCancelled;
        }
        bbsLog('scan: scanner did not start (${error.code})');
        return scanError('unavailable');
      }
      pages = result.images ?? const [];
      if (pages.isEmpty) return scanCancelled;
      bbsLog('scan: ${pages.length} page(s)');
      return await _encode(pages);
    } catch (error) {
      bbsLog('scan: failed (${error.runtimeType})');
      return scanError('failed');
    } finally {
      _busy = false;
      await scanner.close().catchError((Object _) {});
      for (final path in pages) {
        File(path).delete().ignore();
      }
    }
  }

  Future<Map<String, Object>> _encode(List<String> pages) async {
    final name = scanFileName(DateTime.now(), pages: pages.length);
    final pdf = pages.length > 1;
    for (final level in scanLevels) {
      final jpegs = <Uint8List>[];
      for (final path in pages) {
        final bytes = await _native.invokeMethod<Uint8List>('encodeJpeg', {
          'path': path,
          'maxLongSide': level.maxLongSide,
          'quality': level.quality,
        });
        if (bytes == null || bytes.isEmpty) throw StateError('empty page');
        jpegs.add(bytes);
      }
      final file = pdf ? buildJpegPdf(jpegs) : jpegs.single;
      bbsLog('scan: $level → ${file.length} bytes');
      if (file.length <= scanBudgetBytes) {
        return scanSuccess(file, fileName: name, pdf: pdf);
      }
    }
    return scanError('too_large');
  }
}
