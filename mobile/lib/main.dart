import 'package:flutter/foundation.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:material_ui/material_ui.dart';
import 'package:package_info_plus/package_info_plus.dart';

import 'config.dart';
import 'offline/offline_sync.dart';
import 'push/push_service.dart';
import 'screens/web_shell.dart';
import 'security/pinned_http.dart';
import 'strings.dart';
import 'theme.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  // chrome://inspect for debug builds only.
  if (defaultTargetPlatform == TargetPlatform.android) {
    await InAppWebViewController.setWebContentsDebuggingEnabled(kDebugMode);
  }

  final info = await PackageInfo.fromPlatform();
  final defaultUserAgent = await InAppWebViewController.getDefaultUserAgent();
  final userAgent =
      '$defaultUserAgent ${AppConfig.userAgentProduct}/${info.version}';
  PinnedHttp.userAgent = userAgent;

  // v1.26: push notifications; never blocks the app when Firebase is missing or fails.
  await PushService.instance.init();

  // v1.27 part C: is there an offline copy of the meetings (for the offline screen)?
  await OfflineSync.instance.init();

  runApp(
    BbsMeetingApp(
      userAgent: userAgent,
      buildNumber: int.tryParse(info.buildNumber) ?? 0,
    ),
  );
}

class BbsMeetingApp extends StatelessWidget {
  const BbsMeetingApp({
    super.key,
    required this.userAgent,
    required this.buildNumber,
  });

  final String userAgent;
  final int buildNumber;

  @override
  Widget build(BuildContext context) {
    return MaterialApp(
      title: S.appName,
      debugShowCheckedModeBanner: false,
      theme: AppTheme.light,
      home: WebShell(userAgent: userAgent, buildNumber: buildNumber),
    );
  }
}
