import 'package:material_ui/material_ui.dart';

import '../debug_log.dart';
import '../strings.dart';
import 'download_service.dart';

/// The end of every download: "ডাউনলোড সম্পন্ন" with "খুলুন", or a visible
/// error. Shared by the website shell and the file viewer screen.
class DownloadSnacks {
  DownloadSnacks._();

  static void show(ScaffoldMessengerState? messenger, String text, {SnackBarAction? action}) {
    messenger
      ?..hideCurrentSnackBar()
      ..showSnackBar(SnackBar(content: Text(text), action: action));
  }

  static void saved(ScaffoldMessengerState? messenger, SavedFile file) {
    bbsLog('saved ${file.name} (${file.mime}) uri=${file.contentUri} path=${file.path}');
    show(
      messenger,
      S.downloadDone,
      action: SnackBarAction(
        label: S.open,
        onPressed: () async {
          final opened = await DownloadService.instance.open(file).catchError((Object error) {
            bbsLog('open failed: $error');
            return false;
          });
          bbsLog('opened with another app: $opened (${file.name})');
          if (!opened) show(messenger, S.noAppToOpen);
        },
      ),
    );
  }

  static void failed(ScaffoldMessengerState? messenger) => show(messenger, S.downloadFailed);
}
