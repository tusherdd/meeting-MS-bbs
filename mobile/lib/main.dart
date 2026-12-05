import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:material_ui/material_ui.dart';
import 'package:package_info_plus/package_info_plus.dart';

import 'config.dart';
import 'screens/web_shell.dart';
import 'security/pinned_http.dart';
import 'strings.dart';
import 'theme.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();

  final info = await PackageInfo.fromPlatform();
  final defaultUserAgent = await InAppWebViewController.getDefaultUserAgent();
  final userAgent =
      '$defaultUserAgent ${AppConfig.userAgentProduct}/${info.version}';
  PinnedHttp.userAgent = userAgent;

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
