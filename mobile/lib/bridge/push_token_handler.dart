import 'package:flutter_inappwebview/flutter_inappwebview.dart';

import '../offline/offline_sync.dart';
import '../push/push_service.dart';
import 'js_bridge.dart';

/// v1.26 (SPEC.md §15): the website's logout asks for this phone's push token
/// (`callHandler("getPushToken")`, frontend/lib/push-bridge.ts) and then calls
/// DELETE /api/v1/devices, so the phone stops getting that user's notifications.
/// Answers `{ ok: true, token }` or `{ ok: false }`.
/// v1.27 part C: this call is the website's logout signal, so the offline meeting copy is deleted
/// here too (also when push is off). Like every handler it runs only for pages on
/// an allowed https host (JsBridge).
class PushTokenHandler extends BridgeHandler {
  static const String handlerName = 'getPushToken';

  @override
  String get name => handlerName;

  @override
  Future<Object?> handle(InAppWebViewController controller, List<dynamic> args) async {
    await OfflineSync.instance.clear();
    final token = await PushService.instance.tokenForLogout();
    return token == null ? {'ok': false} : {'ok': true, 'token': token};
  }
}
