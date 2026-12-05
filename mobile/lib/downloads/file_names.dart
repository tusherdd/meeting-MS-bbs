/// Pure helpers for download file names and types.
library;

const String _fallbackBase = 'bbs-file';
const int _maxNameLength = 120;

const Map<String, String> _extensionByMime = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      'docx',
  'application/msword': 'doc',
  'application/vnd.android.package-archive': 'apk',
  'text/plain': 'txt',
  'text/csv': 'csv',
};

/// "application/pdf; charset=x" → "application/pdf" (lower case).
String bareMime(String? mime) =>
    (mime ?? '').split(';').first.trim().toLowerCase();

/// Mime type from a file extension (for blob files without a type).
String mimeFromName(String name) {
  final dot = name.lastIndexOf('.');
  if (dot < 0) return 'application/octet-stream';
  final ext = name.substring(dot + 1).toLowerCase();
  for (final entry in _extensionByMime.entries) {
    if (entry.value == ext) return entry.key;
  }
  if (ext == 'jpeg') return 'image/jpeg';
  return 'application/octet-stream';
}

/// A safe file name: no path, no characters Android storage refuses, at most
/// 120 characters (extension kept). Empty → `bbs-file-<time>.<ext>` (extension from the mime type).
String safeFileName(String? raw, {String? mime, DateTime? now}) {
  var name = (raw ?? '').trim();
  // Only the last path segment, never a path.
  name = name.split(RegExp(r'[\\/]')).last;
  name = name.replaceAll(RegExp(r'[\x00-\x1F\x7F:*?"<>|]'), '_');
  name = name.replaceAll(RegExp(r'^[.\s]+|[.\s]+$'), '');

  if (name.isEmpty) {
    final t = (now ?? DateTime.now()).toLocal();
    String two(int v) => v.toString().padLeft(2, '0');
    final stamp =
        '${t.year}${two(t.month)}${two(t.day)}-${two(t.hour)}${two(t.minute)}${two(t.second)}';
    final ext = _extensionByMime[bareMime(mime)] ?? 'bin';
    return '$_fallbackBase-$stamp.$ext';
  }

  if (name.length > _maxNameLength) {
    final dot = name.lastIndexOf('.');
    final ext = dot > 0 && name.length - dot <= 10 ? name.substring(dot) : '';
    name = name.substring(0, _maxNameLength - ext.length) + ext;
  }
  return name;
}

/// The file name from a Content-Disposition header (RFC 6266 basics, same
/// rules as the website's `filenameFromDisposition`). Null when absent.
String? filenameFromDisposition(String? header) {
  if (header == null || header.isEmpty) return null;
  final star = RegExp(
    r"filename\*\s*=\s*(?:UTF-8'')?([^;]+)",
    caseSensitive: false,
  ).firstMatch(header);
  if (star != null) {
    try {
      return Uri.decodeComponent(
        star.group(1)!.trim().replaceAll(RegExp(r'^"|"$'), ''),
      );
    } catch (_) {
      // fall through to the plain form
    }
  }
  final plain = RegExp(
    r'filename\s*=\s*"?([^";]+)"?',
    caseSensitive: false,
  ).firstMatch(header);
  final name = plain?.group(1)?.trim();
  if (name == null || name.isEmpty || RegExp(r'[\\/]').hasMatch(name)) {
    return null;
  }
  return name;
}
