import 'dart:async';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/services.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:material_ui/material_ui.dart';
import 'package:url_launcher/url_launcher.dart';

import '../bridge/file_save_handler.dart';
import '../bridge/js_bridge.dart';
import '../bridge/page_file.dart';
import '../bridge/push_token_handler.dart';
import '../bridge/scan_notice_handler.dart';
import '../config.dart';
import '../debug_log.dart';
import '../downloads/download_service.dart';
import '../downloads/download_snacks.dart';
import '../downloads/file_names.dart';
import '../navigation/url_policy.dart';
import '../offline/offline_sync.dart';
import '../push/push_service.dart';
import '../security/cert_pin.dart';
import '../strings.dart';
import '../theme.dart';
import '../update/update_service.dart';
import 'file_viewer_screen.dart';
import 'offline_meetings_screen.dart';
import 'status_screen.dart';

enum _Overlay { none, offline, certificate }

/// The whole app: the live website in a WebView plus the native pieces
/// (pinning, downloads, back button, offline screen, update check).
class WebShell extends StatefulWidget {
  const WebShell({super.key, required this.userAgent, required this.buildNumber});

  final String userAgent;
  final int buildNumber;

  @override
  State<WebShell> createState() => _WebShellState();
}

class _WebShellState extends State<WebShell> {
  final GlobalKey<ScaffoldMessengerState> _messenger = GlobalKey();
  late final UpdateService _updates = UpdateService(ownBuildNumber: widget.buildNumber);
  late final JsBridge _bridge = JsBridge([
    FileSaveHandler(onFile: _onPageFile, onFailed: _showDownloadFailed),
    PushTokenHandler(), // v1.26: the website's logout
    ScanNoticeHandler(), // v1.27: the notice field's camera scan
  ]);
  late final PullToRefreshController _pullToRefresh = PullToRefreshController(
    settings: PullToRefreshSettings(color: AppTheme.primary),
    onRefresh: () => _web?.reload(),
  );

  InAppWebViewController? _web;
  StreamSubscription<List<ConnectivityResult>>? _connectivity;
  StreamSubscription<Uri>? _pushOpens;
  AppLifecycleListener? _lifecycle;

  _Overlay _overlay = _Overlay.none;
  double _progress = 0;
  bool _online = true;
  bool _mainFrameFailed = false;
  WebUri _lastUrl = WebUri(AppConfig.baseUrl);

  /// v1.27 part C: the stored-meetings screens are open (closed when the connection is back).
  bool _savedOpen = false;

  /// v1.26: a notification tap that started the app opens its page first.
  late final WebUri _startUrl = WebUri.uri(
    PushService.instance.takePendingOpen() ?? AppConfig.baseUri,
  );

  @override
  void initState() {
    super.initState();
    _connectivity = Connectivity().onConnectivityChanged.listen(_onConnectivity);
    unawaited(Connectivity().checkConnectivity().then(_onConnectivity));
    _lifecycle = AppLifecycleListener(onResume: _onResume);
    _pushOpens = PushService.instance.opens.listen(_openFromNotification);
    WidgetsBinding.instance.addPostFrameCallback((_) => _checkUpdates(force: true));
  }

  @override
  void dispose() {
    _connectivity?.cancel();
    _pushOpens?.cancel();
    _lifecycle?.dispose();
    _pullToRefresh.dispose();
    super.dispose();
  }

  // ---------------------------------------------------------------- state

  void _setOverlay(_Overlay value) {
    if (_overlay != value && mounted) setState(() => _overlay = value);
  }

  void _onConnectivity(List<ConnectivityResult> results) {
    final online = results.any((r) => r != ConnectivityResult.none);
    final wasOnline = _online;
    _online = online;
    if (!online) {
      if (_overlay == _Overlay.none) _setOverlay(_Overlay.offline);
    } else if (!wasOnline && _overlay == _Overlay.offline) {
      _closeSaved();
      _retry(); // The connection is back: reload by itself.
    }
  }

  void _onResume() {
    unawaited(_checkUpdates());
    if (_online) unawaited(OfflineSync.instance.onResume());
    if (_online && _overlay == _Overlay.offline && !_savedOpen) _retry();
  }

  Future<void> _checkUpdates({bool force = false}) async {
    final context = _messenger.currentContext;
    if (context == null || !_online) return;
    await _updates.checkIfDue(context, force: force);
  }

  void _retry() {
    _mainFrameFailed = false;
    _setOverlay(_Overlay.none);
    _web?.loadUrl(urlRequest: URLRequest(url: _lastUrl));
  }

  // ---------------------------------------------------------------- offline meetings (v1.27)

  Future<void> _openSaved() async {
    final context = _messenger.currentContext;
    final snapshot = await OfflineSync.instance.load();
    if (snapshot == null || context == null || !context.mounted || _savedOpen) return;
    _savedOpen = true;
    await Navigator.of(context).push(
      MaterialPageRoute<void>(
        builder: (_) => OfflineMeetingsScreen(snapshot: snapshot, onRetry: _retryFromSaved),
      ),
    );
    _savedOpen = false;
  }

  /// "আবার চেষ্টা করুন" / pull-to-refresh on the stored meetings: back to the website when online.
  Future<bool> _retryFromSaved() async {
    final results = await Connectivity().checkConnectivity();
    if (!results.any((r) => r != ConnectivityResult.none)) return false;
    _online = true;
    _closeSaved();
    _retry();
    return true;
  }

  void _closeSaved() {
    final context = _messenger.currentContext;
    if (!_savedOpen || context == null || !context.mounted) return;
    Navigator.of(context).popUntil((route) => route.isFirst);
    _savedOpen = false;
  }

  // ---------------------------------------------------------------- push (v1.26)

  /// A tapped notification (app in the foreground or background): open its page.
  void _openFromNotification(Uri target) {
    if (!isAppUrl(target)) return;
    final url = WebUri.uri(target);
    _lastUrl = url;
    _mainFrameFailed = false;
    _setOverlay(_Overlay.none);
    _web?.loadUrl(urlRequest: URLRequest(url: url));
  }

  /// Every page (full load or in-page navigation of the website): push registration, and once
  /// after login the permission question.
  void _onPageForPush(WebUri? url) {
    PushService.instance.onPageShown(url, _askPushPermission);
    // v1.27 part C: fetch the offline copy (logged-in pages) or delete it (login page).
    OfflineSync.instance.onPageShown(url);
  }

  Future<bool?> _askPushPermission() async {
    final context = _messenger.currentContext;
    if (context == null || !context.mounted) return false;
    return showDialog<bool>(
      context: context,
      barrierDismissible: false,
      builder: (context) => AlertDialog(
        content: const Text(S.pushPermissionBody),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text(S.later)),
          FilledButton(
            onPressed: () => Navigator.of(context).pop(true),
            child: const Text(S.pushAllow),
          ),
        ],
      ),
    );
  }

  // ---------------------------------------------------------------- snackbars

  void _snack(String text) => DownloadSnacks.show(_messenger.currentState, text);

  void _showSaved(SavedFile file) => DownloadSnacks.saved(_messenger.currentState, file);

  void _showDownloadFailed() => DownloadSnacks.failed(_messenger.currentState);

  /// A file from the page: "view" opens PDFs and images in the app viewer,
  /// everything else is saved to Downloads ("খুলুন" opens it).
  Future<void> _onPageFile(PageFile file) async {
    final type = file.mime.isNotEmpty ? file.mime : mimeFromName(file.name);
    final name = safeFileName(file.name, mime: type);
    if (file.action == PageFileAction.view && viewKindFor(type, name) != ViewKind.other) {
      _openViewer(ViewerFile(bytes: file.bytes, name: name, mime: type));
      return;
    }
    final saved = await DownloadService.instance.saveBytes(file.bytes, name, type);
    _showSaved(saved);
  }

  void _openViewer(ViewerFile file) {
    final context = _messenger.currentContext;
    if (context == null) return;
    bbsLog('viewer opened: ${file.name} (${file.mime}, ${file.bytes.length} bytes)');
    unawaited(
      Navigator.of(context).push(
        MaterialPageRoute<void>(
          builder: (_) => FileViewerScreen(title: file.name, load: () async => file),
        ),
      ),
    );
  }

  /// The hook is injected at document start; if a page lost it, inject it again.
  Future<void> _ensureHook(InAppWebViewController controller, WebUri? url) async {
    if (!isAppUrl(url)) return;
    try {
      final present = await controller.evaluateJavascript(source: FileSaveHandler.hookPresentScript);
      if (present == true) return;
      bbsLog('hook missing on ${describeUrl(url)}: injecting again');
      await controller.evaluateJavascript(source: FileSaveHandler.hookScript);
    } catch (error) {
      bbsLog('hook re-check failed: $error');
    }
  }

  /// Debug only: is the file hook present on this page?
  Future<void> _logHookState(InAppWebViewController controller, WebUri? url) async {
    try {
      final state = await controller.evaluateJavascript(
        source: "typeof window.__bbsFileHook + '/' + typeof (window.flutter_inappwebview && "
            "window.flutter_inappwebview.callHandler)",
      );
      bbsLog('onLoadStop ${describeUrl(url)} hook/bridge=$state');
    } catch (error) {
      bbsLog('onLoadStop hook check failed: $error');
    }
  }

  // ---------------------------------------------------------------- navigation

  Future<void> _openExternally(Uri uri) async {
    try {
      await launchUrl(uri, mode: LaunchMode.externalApplication);
    } catch (_) {
      // No app for this link: nothing to do.
    }
  }

  /// Hands a blob:/data: URL to the page script, which sends the bytes back.
  void _savePageFile(Uri uri, String? name, {bool view = false}) {
    _web?.evaluateJavascript(
      source: FileSaveHandler.sendUrlScript(uri.toString(), name, view: view),
    );
  }

  Future<void> _downloadUrl(Uri uri, {String? name, String? mime}) async {
    _snack(S.downloading);
    try {
      final saved = await DownloadService.instance.downloadUrl(
        uri,
        suggestedName: name,
        mime: mime,
      );
      _showSaved(saved);
    } catch (error) {
      bbsLog('downloadUrl failed: $error');
      _showDownloadFailed();
    }
  }

  Future<NavigationActionPolicy> _shouldOverride(NavigationAction action) async {
    final uri = action.request.url;
    if (uri != null && decideUrl(uri) == UrlAction.pageFile) {
      bbsLog('shouldOverrideUrlLoading ${describeUrl(uri)} mainFrame=${action.isForMainFrame}');
    }
    // Sub-frames (the PDF viewer iframe) are left to the page.
    if (uri == null || action.isForMainFrame == false) return NavigationActionPolicy.ALLOW;
    switch (decideUrl(uri)) {
      case UrlAction.inApp:
        return NavigationActionPolicy.ALLOW;
      case UrlAction.pageFile:
        _savePageFile(uri, null, view: true);
        return NavigationActionPolicy.CANCEL;
      case UrlAction.external:
        unawaited(_openExternally(uri));
        return NavigationActionPolicy.CANCEL;
      case UrlAction.block:
        return NavigationActionPolicy.CANCEL;
    }
  }

  /// target="_blank" and window.open: never a second WebView.
  Future<bool> _onCreateWindow(CreateWindowAction action) async {
    final uri = action.request.url;
    bbsLog('onCreateWindow ${describeUrl(uri)}');
    if (uri == null) return false;
    switch (decideUrl(uri)) {
      case UrlAction.inApp:
        await _web?.loadUrl(urlRequest: URLRequest(url: uri));
      case UrlAction.pageFile:
        _savePageFile(uri, null, view: true);
      case UrlAction.external:
        await _openExternally(uri);
      case UrlAction.block:
        break;
    }
    return false;
  }

  void _onDownloadStart(DownloadStartRequest request) {
    final uri = request.url;
    bbsLog('onDownloadStartRequest ${describeUrl(uri)} mime=${request.mimeType} '
        'name=${request.suggestedFilename}');
    switch (decideUrl(uri)) {
      case UrlAction.inApp:
        unawaited(_downloadUrl(uri, name: request.suggestedFilename, mime: request.mimeType));
      case UrlAction.pageFile:
        _savePageFile(uri, request.suggestedFilename);
      case UrlAction.external:
        unawaited(_openExternally(uri));
      case UrlAction.block:
        break;
    }
  }

  // ---------------------------------------------------------------- security

  Future<ServerTrustAuthResponse> _onServerTrust(URLAuthenticationChallenge challenge) async {
    // Only called when Android itself does not trust the certificate.
    final host = challenge.protectionSpace.host;
    final der = challenge.protectionSpace.sslCertificate?.x509Certificate?.encoded;
    if (der != null && isTrustedCert(host, der)) {
      return ServerTrustAuthResponse(action: ServerTrustAuthResponseAction.PROCEED);
    }
    if (AppConfig.allowedHosts.contains(host.toLowerCase())) {
      _setOverlay(_Overlay.certificate);
    }
    return ServerTrustAuthResponse(action: ServerTrustAuthResponseAction.CANCEL);
  }

  // ---------------------------------------------------------------- back button

  Future<void> _onBack() async {
    final web = _web;
    if (_overlay == _Overlay.none && web != null && await web.canGoBack()) {
      await web.goBack();
      return;
    }
    final context = _messenger.currentContext;
    if (context == null || !context.mounted) return;
    final exit = await showDialog<bool>(
      context: context,
      builder: (context) => AlertDialog(
        title: const Text(S.exitTitle),
        actions: [
          TextButton(onPressed: () => Navigator.of(context).pop(false), child: const Text(S.no)),
          FilledButton(onPressed: () => Navigator.of(context).pop(true), child: const Text(S.yes)),
        ],
      ),
    );
    if (exit == true) await SystemNavigator.pop();
  }

  // ---------------------------------------------------------------- build

  InAppWebViewSettings get _settings => InAppWebViewSettings(
    userAgent: widget.userAgent,
    javaScriptEnabled: true,
    domStorageEnabled: true,
    databaseEnabled: true,
    thirdPartyCookiesEnabled: false,
    useShouldOverrideUrlLoading: true,
    useOnDownloadStart: true,
    supportMultipleWindows: true,
    javaScriptCanOpenWindowsAutomatically: true,
    mixedContentMode: MixedContentMode.MIXED_CONTENT_NEVER_ALLOW,
    allowFileAccess: false,
    allowFileAccessFromFileURLs: false,
    allowUniversalAccessFromFileURLs: false,
    geolocationEnabled: false,
    mediaPlaybackRequiresUserGesture: true,
    isInspectable: kDebugMode,
    supportZoom: false,
  );

  @override
  Widget build(BuildContext context) {
    return ScaffoldMessenger(
      key: _messenger,
      child: PopScope(
        canPop: false,
        onPopInvokedWithResult: (didPop, _) {
          if (!didPop) unawaited(_onBack());
        },
        child: Scaffold(
          body: SafeArea(
            child: Stack(
              children: [
                InAppWebView(
                  initialUrlRequest: URLRequest(url: _startUrl),
                  initialSettings: _settings,
                  initialUserScripts: _bridge.userScripts,
                  pullToRefreshController: _pullToRefresh,
                  onWebViewCreated: (controller) {
                    _web = controller;
                    _bridge.register(controller);
                  },
                  onLoadStart: (_, url) {
                    _mainFrameFailed = false;
                    if (url != null && isAppUrl(url)) _lastUrl = url;
                  },
                  onLoadStop: (controller, url) {
                    unawaited(_ensureHook(controller, url));
                    if (kDebugMode) unawaited(_logHookState(controller, url));
                    _pullToRefresh.endRefreshing();
                    if (!_mainFrameFailed) _onPageForPush(url);
                    if (!_mainFrameFailed && _overlay == _Overlay.offline && _online) {
                      _setOverlay(_Overlay.none);
                    }
                  },
                  // The website is a single-page app: after login it navigates without a full
                  // page load, so in-page navigations count too (debounced in PushService).
                  onUpdateVisitedHistory: (_, url, _) => _onPageForPush(url),
                  onConsoleMessage: (_, message) {
                    // Debug builds only: the page's console (incl. the "[bbs-hook]" lines).
                    bbsLog('console ${message.messageLevel}: ${message.message}');
                  },
                  onProgressChanged: (_, progress) {
                    if (progress == 100) _pullToRefresh.endRefreshing();
                    if (mounted) setState(() => _progress = progress / 100);
                  },
                  onReceivedError: (_, request, error) {
                    if (request.isForMainFrame == false) return;
                    if (error.type == WebResourceErrorType.CANCELLED) return;
                    _mainFrameFailed = true;
                    _pullToRefresh.endRefreshing();
                    // Never show the WebView's own error page.
                    if (_overlay != _Overlay.certificate) _setOverlay(_Overlay.offline);
                  },
                  shouldOverrideUrlLoading: (_, action) => _shouldOverride(action),
                  onCreateWindow: (_, action) => _onCreateWindow(action),
                  onDownloadStartRequest: (_, request) => _onDownloadStart(request),
                  onReceivedServerTrustAuthRequest: (_, challenge) => _onServerTrust(challenge),
                  // No location, camera or microphone for web pages (file upload
                  // with the camera goes through the file chooser, not this).
                  onGeolocationPermissionsShowPrompt: (_, origin) async =>
                      GeolocationPermissionShowPromptResponse(
                        origin: origin,
                        allow: false,
                        retain: false,
                      ),
                  onPermissionRequest: (_, request) async => PermissionResponse(
                    resources: request.resources,
                    action: PermissionResponseAction.DENY,
                  ),
                ),
                if (_progress < 1 && _overlay == _Overlay.none)
                  LinearProgressIndicator(
                    value: _progress == 0 ? null : _progress,
                    minHeight: 3,
                    color: AppTheme.primary,
                    backgroundColor: Colors.transparent,
                  ),
                if (_overlay == _Overlay.offline)
                  Positioned.fill(
                    child: ValueListenableBuilder<bool>(
                      valueListenable: OfflineSync.instance.hasData,
                      builder: (_, hasData, _) => StatusScreen.offline(
                        onRetry: _retry,
                        onSavedMeetings: hasData ? () => unawaited(_openSaved()) : null,
                      ),
                    ),
                  ),
                if (_overlay == _Overlay.certificate)
                  Positioned.fill(child: StatusScreen.certificate(onRetry: _retry)),
              ],
            ),
          ),
        ),
      ),
    );
  }
}
