/// Pure parsing of what the page script sends for a file (unit-tested).
library;

import 'dart:typed_data';

import '../downloads/file_names.dart';

/// What the user asked for on the website.
enum PageFileAction {
  /// `<a download>` click (saveBlob()): save to Downloads.
  save,

  /// `window.open(blobUrl)` ("open in a new tab"): show it in the app.
  view,
}

/// How the app shows a file it was asked to view.
enum ViewKind { pdf, image, other }

/// PDF and the two image types the website shows; everything else is saved
/// and opened with another app ("খুলুন").
ViewKind viewKindFor(String mime, String name) {
  final type = bareMime(mime);
  final effective =
      type.isEmpty || type == 'application/octet-stream' ? mimeFromName(name) : type;
  if (effective == 'application/pdf') return ViewKind.pdf;
  if (effective == 'image/jpeg' || effective == 'image/png') return ViewKind.image;
  return ViewKind.other;
}

/// True when the page itself shows something else if the app refuses the file
/// (`fallback: true`, sent by the website's `openInAppViewer`, which then opens
/// its own panel). The app shows no error snackbar for such a request.
bool callerHandlesFailure(Object? payload) => payload is Map && payload['fallback'] == true;

/// A file the page read from a blob:/data: URL.
class PageFile {
  const PageFile({
    required this.bytes,
    required this.name,
    required this.mime,
    required this.action,
    this.fallback = false,
  });

  final Uint8List bytes;

  /// The name the page gave (`<a download>`), may be empty.
  final String name;

  /// Bare mime type ('' when unknown).
  final String mime;
  final PageFileAction action;

  /// See [callerHandlesFailure].
  final bool fallback;

  /// Payload `{ok: true, action, name, mime, dataUrl}` from the page script.
  /// Null when it is not that shape, the data URL is broken, empty or larger
  /// than [maxBytes]. The page reads every Blob as a data URL (FileReader), so
  /// blob: and data: links arrive the same way.
  static PageFile? tryParse(Object? payload, {required int maxBytes}) {
    if (payload is! Map || payload['ok'] != true) return null;
    final dataUrl = payload['dataUrl'];
    if (dataUrl is! String || !dataUrl.startsWith('data:')) return null;
    // Base64 is 4/3 of the bytes; allow the header on top.
    if (dataUrl.length > maxBytes * 4 ~/ 3 + 512) return null;

    final Uint8List bytes;
    final String dataMime;
    try {
      final data = UriData.parse(dataUrl);
      bytes = data.contentAsBytes();
      dataMime = data.mimeType;
    } on FormatException {
      return null;
    }
    if (bytes.isEmpty || bytes.length > maxBytes) return null;

    final name = payload['name'];
    final mime = payload['mime'];
    final declared = bareMime(mime is String ? mime : null);
    return PageFile(
      bytes: bytes,
      name: name is String ? name.trim() : '',
      // An empty Blob type becomes "text/plain" in a data URL: ignore that default.
      mime: declared.isNotEmpty
          ? declared
          : (dataMime == 'text/plain' ? '' : bareMime(dataMime)),
      action: payload['action'] == 'view' ? PageFileAction.view : PageFileAction.save,
      fallback: callerHandlesFailure(payload),
    );
  }
}
