import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:material_ui/material_ui.dart';
import 'package:open_filex/open_filex.dart';
import 'package:path_provider/path_provider.dart';

import '../config.dart';
import '../security/pinned_http.dart';
import '../strings.dart';
import 'version_check.dart';

/// Checks {BASE_URL}/api/v1/app/android-version on start and (at most every 6
/// hours) on resume. Any failure (404, network, bad JSON) is ignored silently.
class UpdateService {
  UpdateService({required this.ownBuildNumber});

  final int ownBuildNumber;

  DateTime? _lastCheck;
  bool _busy = false;

  static const int _maxJsonBytes = 64 * 1024;
  static const int _maxApkBytes = 200 * 1024 * 1024;

  /// Runs the check when allowed by the interval and shows the dialog.
  Future<void> checkIfDue(BuildContext context, {bool force = false}) async {
    final now = DateTime.now();
    if (_busy) return;
    if (!force && !shouldCheckForUpdate(_lastCheck, now, AppConfig.updateCheckInterval)) {
      return;
    }
    _busy = true;
    _lastCheck = now;
    try {
      final info = await _fetch();
      if (info == null || !context.mounted) return;
      final decision = decideUpdate(ownBuildNumber, info);
      if (decision == UpdateDecision.none) return;
      await _showDialog(context, info, required: decision == UpdateDecision.required);
    } catch (error) {
      debugPrint('Update check skipped: ${error.runtimeType}');
    } finally {
      _busy = false;
    }
  }

  Future<AndroidVersionInfo?> _fetch() async {
    final url = AppConfig.baseUri.resolve(AppConfig.updatePath);
    final response = await PinnedHttp.get(
      url,
      headers: {HttpHeaders.acceptHeader: 'application/json'},
      timeout: const Duration(seconds: 15),
    );
    if (response.statusCode != HttpStatus.ok) {
      await response.drain<void>();
      return null;
    }
    final bytes = <int>[];
    await for (final chunk in response) {
      bytes.addAll(chunk);
      if (bytes.length > _maxJsonBytes) return null;
    }
    return AndroidVersionInfo.tryParse(
      jsonDecode(utf8.decode(bytes)),
      baseUri: AppConfig.baseUri,
    );
  }

  Future<void> _showDialog(
    BuildContext context,
    AndroidVersionInfo info, {
    required bool required,
  }) async {
    final update = await showDialog<bool>(
      context: context,
      barrierDismissible: !required,
      builder: (context) => PopScope(
        canPop: !required,
        child: AlertDialog(
          title: Text(S.updateTitle(info.versionName)),
          content: info.notes.isEmpty
              ? null
              : SingleChildScrollView(child: Text(info.notes)),
          actions: [
            if (!required)
              TextButton(
                onPressed: () => Navigator.of(context).pop(false),
                child: const Text(S.later),
              ),
            FilledButton(
              onPressed: () => Navigator.of(context).pop(true),
              child: const Text(S.updateNow),
            ),
          ],
        ),
      ),
    );
    if (update != true || !context.mounted) return;

    final ok = await _downloadAndInstall(context, info);
    if (!context.mounted) return;
    if (!ok) {
      ScaffoldMessenger.of(context).showSnackBar(
        const SnackBar(content: Text(S.updateFailed)),
      );
      // A required update keeps asking.
      if (required) await _showDialog(context, info, required: true);
    }
  }

  /// Downloads the APK with the pinned client (progress dialog), then opens
  /// the Android installer. The installer itself checks that the new APK is
  /// signed with the same key as the installed app.
  Future<bool> _downloadAndInstall(BuildContext context, AndroidVersionInfo info) async {
    final progress = ValueNotifier<double?>(null);
    final navigator = Navigator.of(context);
    unawaited(
      showDialog<void>(
        context: context,
        barrierDismissible: false,
        builder: (_) => PopScope(
          canPop: false,
          child: AlertDialog(
            title: const Text(S.updateDownloading),
            content: ValueListenableBuilder<double?>(
              valueListenable: progress,
              builder: (_, value, _) => LinearProgressIndicator(value: value),
            ),
          ),
        ),
      ),
    );

    File? apk;
    try {
      final dir = Directory('${(await getTemporaryDirectory()).path}/updates');
      if (await dir.exists()) await dir.delete(recursive: true);
      await dir.create(recursive: true);
      apk = File('${dir.path}/bbs-meeting-${info.versionCode}.apk');

      final response = await PinnedHttp.get(info.apkUrl, timeout: const Duration(minutes: 5));
      if (response.statusCode != HttpStatus.ok) {
        await response.drain<void>();
        return false;
      }
      final total = response.contentLength;
      final sink = apk.openWrite();
      var received = 0;
      try {
        await for (final chunk in response) {
          received += chunk.length;
          if (received > _maxApkBytes) return false;
          sink.add(chunk);
          if (total > 0) progress.value = received / total;
        }
      } finally {
        await sink.close();
      }
      if (!await _looksLikeApk(apk)) return false;

      final result = await OpenFilex.open(
        apk.path,
        type: 'application/vnd.android.package-archive',
      );
      return result.type == ResultType.done;
    } catch (error) {
      debugPrint('Update download failed: ${error.runtimeType}');
      return false;
    } finally {
      if (navigator.mounted) navigator.pop();
      progress.dispose();
    }
  }

  /// An APK is a ZIP file: it starts with "PK\x03\x04".
  Future<bool> _looksLikeApk(File file) async {
    if (!await file.exists() || await file.length() < 4) return false;
    final head = await file.openRead(0, 4).first;
    return head.length >= 4 &&
        head[0] == 0x50 &&
        head[1] == 0x4B &&
        head[2] == 0x03 &&
        head[3] == 0x04;
  }
}
