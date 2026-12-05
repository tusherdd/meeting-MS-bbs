import 'dart:convert';

import 'package:flutter_inappwebview/flutter_inappwebview.dart';

import '../downloads/download_service.dart';
import 'js_bridge.dart';

/// Saves files the website builds in the browser (blob: and data: URLs).
///
/// The website downloads every file the same way (`saveBlob()` in
/// frontend/lib/api.ts): fetch with the session → Blob → `<a download>`
/// click. The file viewer also calls `window.open(blobUrl)` when the browser
/// cannot show PDFs inline (Android WebView). The script below catches both,
/// reads the Blob in the page and sends it here as base64.
class FileSaveHandler extends BridgeHandler {
  FileSaveHandler({required this.onSaved, required this.onFailed});

  static const String handlerName = 'bbsSaveFile';

  /// Called after the file is in Downloads.
  final void Function(SavedFile file) onSaved;

  /// Called when the page could not read the file or saving failed.
  final void Function() onFailed;

  @override
  String get name => handlerName;

  @override
  List<String> get userScripts => const [hookScript];

  /// JS to send a blob:/data: URL to Dart (used by the WebView callbacks for
  /// downloads or windows the hook did not catch).
  static String sendUrlScript(String url, String? fileName) =>
      'window.__bbsSendFile && window.__bbsSendFile(${jsonEncode(url)}, ${jsonEncode(fileName ?? '')});';

  @override
  Future<Object?> handle(InAppWebViewController controller, List<dynamic> args) async {
    final data = args.isNotEmpty ? args.first : null;
    if (data is! Map || data['ok'] != true) {
      onFailed();
      return {'ok': false};
    }
    final base64Data = data['base64'];
    if (base64Data is! String ||
        base64Data.length > DownloadService.maxBytes * 4 ~/ 3 + 4) {
      onFailed();
      return {'ok': false};
    }
    try {
      final saved = await DownloadService.instance.saveBytes(
        base64Decode(base64Data),
        data['name'] as String?,
        data['mime'] as String?,
      );
      onSaved(saved);
      return {'ok': true};
    } catch (_) {
      onFailed();
      return {'ok': false};
    }
  }

  static const String hookScript = r'''
(function () {
  if (window.__bbsFileHook) return;
  window.__bbsFileHook = true;

  function callDart(payload) {
    if (window.flutter_inappwebview && window.flutter_inappwebview.callHandler) {
      window.flutter_inappwebview.callHandler('bbsSaveFile', payload);
    }
  }

  // Read a blob:/data: URL in the page and hand it to the app as base64.
  window.__bbsSendFile = function (url, name) {
    fetch(url)
      .then(function (res) { return res.blob(); })
      .then(function (blob) {
        return new Promise(function (resolve, reject) {
          var reader = new FileReader();
          reader.onload = function () { resolve({ dataUrl: String(reader.result), type: blob.type }); };
          reader.onerror = function () { reject(reader.error); };
          reader.readAsDataURL(blob);
        });
      })
      .then(function (r) {
        var comma = r.dataUrl.indexOf(',');
        callDart({ ok: true, name: name || '', mime: r.type || '', base64: r.dataUrl.slice(comma + 1) });
      })
      .catch(function () { callDart({ ok: false }); });
  };

  function isPageFile(url) { return /^(blob:|data:)/i.test(String(url || '')); }

  // <a href="blob:…" download="name.pdf"> clicks (saveBlob() in the website).
  document.addEventListener('click', function (event) {
    var el = event.target;
    while (el && el.nodeName !== 'A') el = el.parentElement;
    if (!el || !isPageFile(el.getAttribute('href'))) return;
    event.preventDefault();
    window.__bbsSendFile(el.href, el.getAttribute('download') || '');
  }, true);

  // window.open(blobUrl) from the file viewer ("open in a new tab").
  var originalOpen = window.open;
  window.open = function (url) {
    if (isPageFile(url)) {
      window.__bbsSendFile(String(url), '');
      return null;
    }
    return originalOpen.apply(window, arguments);
  };
})();
''';
}
