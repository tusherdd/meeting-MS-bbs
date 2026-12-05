import 'dart:collection';

import 'package:flutter/foundation.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';

import '../debug_log.dart';
import '../navigation/url_policy.dart';

/// One feature that talks to the website through JavaScript.
///
/// Later parts plug in here (push notifications, camera scan, offline meeting
/// list): implement this class and add the instance to [JsBridge.handlers] in
/// `screens/web_shell.dart`. The page calls a handler with
/// `window.flutter_inappwebview.callHandler(name, ...args)`.
abstract class BridgeHandler {
  /// Handler name the page uses in `callHandler`.
  String get name;

  /// JavaScript injected at document start (main frame, allowed origins only).
  List<String> get userScripts => const [];

  /// Called with the arguments from the page; the return value goes back to
  /// the page as the resolved Promise value (must be JSON-encodable).
  Future<Object?> handle(InAppWebViewController controller, List<dynamic> args);
}

/// Registers every [BridgeHandler] on the WebView.
///
/// A call is accepted only while the main frame shows an allowed https host;
/// otherwise the page gets `null` and nothing runs.
class JsBridge {
  JsBridge(this.handlers);

  final List<BridgeHandler> handlers;

  /// User scripts for `InAppWebView.initialUserScripts`.
  UnmodifiableListView<UserScript> get userScripts => UnmodifiableListView([
    for (final handler in handlers)
      for (final source in handler.userScripts)
        UserScript(
          source: source,
          injectionTime: UserScriptInjectionTime.AT_DOCUMENT_START,
          forMainFrameOnly: true,
          allowedOriginRules: allowedOrigins(),
        ),
  ]);

  void register(InAppWebViewController controller) {
    for (final handler in handlers) {
      controller.addJavaScriptHandler(
        handlerName: handler.name,
        callback: (args) async {
          final page = await controller.getUrl();
          bbsLog('handler ${handler.name} called on ${describeUrl(page)}');
          if (!isAppUrl(page)) {
            bbsLog('handler ${handler.name} refused: page is not an app URL');
            return null;
          }
          try {
            return await handler.handle(controller, args);
          } catch (error) {
            debugPrint('Bridge handler ${handler.name} failed: ${error.runtimeType}');
            return {'ok': false};
          }
        },
      );
    }
  }
}
