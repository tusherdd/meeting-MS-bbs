import 'dart:async';
import 'dart:io';

import 'package:flutter/services.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:open_filex/open_filex.dart';
import 'package:path_provider/path_provider.dart';

import '../navigation/url_policy.dart';
import '../security/pinned_http.dart';
import 'file_names.dart';

/// A file saved in the public Downloads folder.
class SavedFile {
  const SavedFile({required this.name, required this.mime, this.contentUri, this.path});

  final String name;
  final String mime;

  /// MediaStore URI (Android 10+).
  final String? contentUri;

  /// File path (Android 7–9).
  final String? path;
}

/// Saves files to the public Downloads folder and opens them.
///
/// Android 10+: MediaStore (no permission). Android 7–9: the public folder
/// with WRITE_EXTERNAL_STORAGE (asked once, maxSdkVersion 28). The native
/// part is in android/app/src/main/kotlin/.../MainActivity.kt.
class DownloadService {
  DownloadService._();

  static final DownloadService instance = DownloadService._();

  static const MethodChannel _channel = MethodChannel(
    'bd.gov.bbs.bbs_meeting/downloads',
  );

  /// Largest file accepted from the page or the server (the website's own
  /// limit is 5 MB per file; report PDFs can be larger).
  static const int maxBytes = 50 * 1024 * 1024;

  /// Saves [bytes] (from a blob:/data: URL) under [name].
  Future<SavedFile> saveBytes(Uint8List bytes, String? name, String? mime) async {
    if (bytes.isEmpty || bytes.length > maxBytes) {
      throw const FileSystemException('File is empty or too large');
    }
    final type = _typeFor(name, mime);
    final fileName = safeFileName(name, mime: type);
    final temp = await _tempFile(fileName);
    try {
      await temp.writeAsBytes(bytes, flush: true);
      return await _publish(temp, fileName, type);
    } finally {
      await _deleteQuietly(temp);
    }
  }

  /// Downloads an https URL of an allowed host with the WebView's cookies and
  /// the pinned client; the server's file name (Content-Disposition) is kept.
  Future<SavedFile> downloadUrl(
    Uri url, {
    String? suggestedName,
    String? mime,
  }) async {
    if (!isAppUrl(url)) throw ArgumentError('Not an app URL');

    final cookies = await CookieManager.instance().getCookies(url: WebUri.uri(url));
    final cookieHeader = cookies
        .where((c) => c.name.isNotEmpty)
        .map((c) => '${c.name}=${c.value}')
        .join('; ');

    final response = await PinnedHttp.get(
      url,
      headers: {if (cookieHeader.isNotEmpty) HttpHeaders.cookieHeader: cookieHeader},
      timeout: const Duration(minutes: 2),
    );
    if (response.statusCode != HttpStatus.ok) {
      await response.drain<void>();
      throw HttpException('HTTP ${response.statusCode}', uri: url);
    }
    final declared = response.contentLength;
    if (declared > maxBytes) {
      await response.drain<void>();
      throw const FileSystemException('File too large');
    }

    final headerName = filenameFromDisposition(
      response.headers.value('content-disposition'),
    );
    final lastSegment = url.pathSegments.isEmpty ? null : url.pathSegments.last;
    final type = _typeFor(
      headerName ?? suggestedName ?? lastSegment,
      response.headers.contentType?.mimeType ?? mime,
    );
    final fileName = safeFileName(
      headerName ?? suggestedName ?? lastSegment,
      mime: type,
    );

    final temp = await _tempFile(fileName);
    try {
      final sink = temp.openWrite();
      var received = 0;
      try {
        await for (final chunk in response) {
          received += chunk.length;
          if (received > maxBytes) {
            throw const FileSystemException('File too large');
          }
          sink.add(chunk);
        }
      } finally {
        await sink.close();
      }
      if (received == 0) throw const FileSystemException('Empty file');
      return await _publish(temp, fileName, type);
    } finally {
      await _deleteQuietly(temp);
    }
  }

  /// Opens a saved file with another app. False when no app can open it.
  Future<bool> open(SavedFile file) async {
    final uri = file.contentUri;
    if (uri != null) {
      final ok = await _channel.invokeMethod<bool>('openUri', {
        'uri': uri,
        'mime': file.mime,
      });
      return ok ?? false;
    }
    final path = file.path;
    if (path == null) return false;
    final result = await OpenFilex.open(path, type: file.mime);
    return result.type == ResultType.done;
  }

  Future<SavedFile> _publish(File temp, String name, String mime) async {
    final result = await _channel.invokeMapMethod<String, Object?>(
      'saveToDownloads',
      {'path': temp.path, 'name': name, 'mime': mime},
    );
    if (result == null) throw const FileSystemException('Not saved');
    return SavedFile(
      name: (result['name'] as String?) ?? name,
      mime: mime,
      contentUri: result['uri'] as String?,
      path: result['path'] as String?,
    );
  }

  String _typeFor(String? name, String? mime) {
    final bare = bareMime(mime);
    if (bare.isNotEmpty && bare != 'application/octet-stream') return bare;
    return name == null ? 'application/octet-stream' : mimeFromName(name);
  }

  Future<File> _tempFile(String name) async {
    final dir = Directory('${(await getTemporaryDirectory()).path}/downloads');
    await dir.create(recursive: true);
    final stamp = DateTime.now().microsecondsSinceEpoch;
    return File('${dir.path}/$stamp-$name');
  }

  Future<void> _deleteQuietly(File file) async {
    try {
      if (await file.exists()) await file.delete();
    } catch (_) {
      // A leftover temp file is harmless; the cache folder is cleaned by Android.
    }
  }
}
