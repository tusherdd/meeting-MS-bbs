import 'package:flutter_inappwebview/flutter_inappwebview.dart';

import '../scan/scan_service.dart';
import 'js_bridge.dart';

/// v1.27 part B (SPEC.md §15): the notice field's "ক্যামেরা দিয়ে স্ক্যান করুন"
/// (frontend/lib/scan-bridge.ts) calls `callHandler("scanNotice")`. Answers
/// `{ ok: true, fileName, mimeType, base64 }` (one page: JPEG, several: PDF),
/// `{ ok: false, cancelled: true }` or `{ ok: false, error }`. Like every handler it
/// runs only for pages on an allowed https host (JsBridge).
class ScanNoticeHandler extends BridgeHandler {
  static const String handlerName = 'scanNotice';

  @override
  String get name => handlerName;

  @override
  Future<Object?> handle(InAppWebViewController controller, List<dynamic> args) =>
      ScanService.instance.scan();
}
