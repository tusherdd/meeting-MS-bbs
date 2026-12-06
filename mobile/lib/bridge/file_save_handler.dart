import 'dart:convert';

import 'package:flutter_inappwebview/flutter_inappwebview.dart';

import '../debug_log.dart';
import '../downloads/download_service.dart';
import 'js_bridge.dart';
import 'page_file.dart';

/// Receives files the website builds in the browser (blob: and data: URLs).
///
/// The website downloads every file the same way (`saveBlob()` in
/// frontend/lib/api.ts): fetch with the session → Blob → `<a download>`
/// click. The file viewer calls `window.open(blobUrl)` ("open in a new tab")
/// because Android WebView cannot show PDFs inline.
///
/// The website's CSP (`connect-src 'self'`) forbids `fetch(blob:)`, so the
/// script below keeps every Blob the page creates (`URL.createObjectURL`) and
/// reads it with FileReader, which the CSP does not cover. Revoking the URL
/// does not lose the Blob before it was read.
class FileSaveHandler extends BridgeHandler {
  FileSaveHandler({required this.onFile, required this.onFailed});

  static const String handlerName = 'bbsSaveFile';

  /// Called with the bytes; [PageFile.action] says save or view.
  final Future<void> Function(PageFile file) onFile;

  /// Called when the page could not read the file or it is not acceptable
  /// (the user sees "ডাউনলোড করা যায়নি").
  final void Function() onFailed;

  @override
  String get name => handlerName;

  @override
  List<String> get userScripts => const [hookScript];

  /// JS to send a blob:/data: URL to Dart (used by the WebView callbacks for
  /// downloads or windows the hook did not catch).
  static String sendUrlScript(String url, String? fileName, {bool view = false}) =>
      'window.__bbsSendFile && window.__bbsSendFile(${jsonEncode(url)}, '
      '${jsonEncode(fileName ?? '')}, ${jsonEncode(view ? 'view' : 'save')});';

  /// Checks that the hook is present (re-injected after onLoadStop if not).
  /// A non-https document (the blank page between a certificate check and the
  /// real page) never gets it.
  static const String hookPresentScript =
      "window.__bbsFileHook === true || location.protocol !== 'https:'";

  @override
  Future<Object?> handle(InAppWebViewController controller, List<dynamic> args) async {
    final data = args.isNotEmpty ? args.first : null;
    final file = PageFile.tryParse(data, maxBytes: DownloadService.maxBytes);
    // The website's openInAppViewer opens its own panel when the app refuses:
    // no "ডাউনলোড করা যায়নি" then (it is not a failed download).
    final quiet = callerHandlesFailure(data);
    if (file == null) {
      bbsLog('bbsSaveFile: refused: ${data is Map ? (data['error'] ?? 'bad payload') : 'no payload'}'
          '${quiet ? ' (website falls back, no snackbar)' : ''}');
      if (!quiet) onFailed();
      return {'ok': false};
    }
    if (quiet && file.action == PageFileAction.view && viewKindFor(file.mime, file.name) == ViewKind.other) {
      bbsLog('bbsSaveFile: not viewable in the app (${file.mime}); website falls back');
      return {'ok': false};
    }
    bbsLog('bbsSaveFile: ${file.action.name} ${file.bytes.length} bytes, '
        'name=${file.name} mime=${file.mime}');
    try {
      await onFile(file);
      return {'ok': true};
    } catch (error) {
      bbsLog('bbsSaveFile: failed: $error');
      if (!quiet) onFailed();
      return {'ok': false};
    }
  }

  static const String hookScript = r'''
(function () {
  if (window.__bbsFileHook) return;
  window.__bbsFileHook = true;
  function log(m) { try { console.log('[bbs-hook] ' + m); } catch (e) {} }

  function callDart(payload) {
    if (window.flutter_inappwebview && window.flutter_inappwebview.callHandler) {
      window.flutter_inappwebview.callHandler('bbsSaveFile', payload);
    } else {
      log('bridge not ready');
    }
  }

  // Keep the Blob behind every blob: URL the page creates (at most 30, oldest
  // dropped). A revoked URL keeps its Blob for one more minute so a click that
  // revokes right after (saveBlob() waits 10 s) can still be read.
  var blobs = new Map();
  var originalCreate = URL.createObjectURL;
  var originalRevoke = URL.revokeObjectURL;
  URL.createObjectURL = function (obj) {
    var url = originalCreate.apply(URL, arguments);
    if (obj instanceof Blob) {
      blobs.set(url, obj);
      if (blobs.size > 30) blobs.delete(blobs.keys().next().value);
    }
    return url;
  };
  URL.revokeObjectURL = function (url) {
    if (blobs.has(url)) setTimeout(function () { blobs.delete(url); }, 60000);
    return originalRevoke.apply(URL, arguments);
  };

  function readBlob(blob) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () { resolve(String(reader.result)); };
      reader.onerror = function () { reject(reader.error || new Error('FileReader failed')); };
      reader.readAsDataURL(blob);
    });
  }

  // Read a blob:/data: URL and hand it to the app. No fetch(): the CSP forbids it.
  window.__bbsSendFile = function (url, name, action) {
    url = String(url || '');
    action = action === 'view' ? 'view' : 'save';
    log(action + ' ' + url.slice(0, 5) + ' name=' + (name || ''));
    var read;
    if (/^data:/i.test(url)) {
      read = Promise.resolve({ dataUrl: url, type: '' });
    } else if (blobs.has(url)) {
      var blob = blobs.get(url);
      read = readBlob(blob).then(function (d) { return { dataUrl: d, type: blob.type }; });
    } else {
      read = Promise.reject(new Error('unknown blob URL (created before the hook?)'));
    }
    read
      .then(function (r) {
        log('read ' + r.dataUrl.length + ' chars, type=' + r.type);
        callDart({ ok: true, action: action, name: name || '', mime: r.type || '', dataUrl: r.dataUrl });
      })
      .catch(function (e) {
        log('read failed: ' + e);
        callDart({ ok: false, error: String(e) });
      });
  };

  function isPageFile(url) { return /^(blob:|data:)/i.test(String(url || '')); }

  // <a href="blob:…" download="name.pdf"> clicks (saveBlob() in the website).
  document.addEventListener('click', function (event) {
    var el = event.target;
    while (el && el.nodeName !== 'A') el = el.parentElement;
    if (!el || !isPageFile(el.getAttribute('href'))) return;
    log('click on <a>');
    event.preventDefault();
    window.__bbsSendFile(el.href, el.getAttribute('download') || '', el.hasAttribute('download') ? 'save' : 'view');
  }, true);

  // a.click() on an anchor that is not in the page never reaches the listener above.
  var originalClick = HTMLAnchorElement.prototype.click;
  HTMLAnchorElement.prototype.click = function () {
    if (!this.isConnected && isPageFile(this.getAttribute('href'))) {
      log('click() on a detached <a>');
      window.__bbsSendFile(this.href, this.getAttribute('download') || '', this.hasAttribute('download') ? 'save' : 'view');
      return;
    }
    return originalClick.apply(this, arguments);
  };

  // The file name the website's viewer panel shows (from Content-Disposition).
  function viewerTitle() {
    var h = document.querySelector('dialog[open] h2');
    return h ? String(h.getAttribute('title') || h.textContent || '').trim() : '';
  }

  // window.open(blobUrl) from the file viewer ("open in a new tab").
  var originalOpen = window.open;
  window.open = function (url) {
    if (isPageFile(url)) {
      log('window.open ' + String(url).slice(0, 5));
      window.__bbsSendFile(String(url), viewerTitle(), 'view');
      return null;
    }
    return originalOpen.apply(window, arguments);
  };
  log('installed on ' + location.pathname);
})();
''';
}
