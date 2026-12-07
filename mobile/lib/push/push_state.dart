import 'dart:convert';
import 'dart:io';

import 'package:path_provider/path_provider.dart';

/// v1.26: what the app remembers about push (app-private file, not backed up: allowBackup=false).
/// The token itself is not secret to the user's own phone, but it is never logged.
class PushState {
  PushState({this.lastToken, this.lastRegisteredAt, this.permissionAsked = false});

  /// The token last accepted by POST /api/v1/devices.
  String? lastToken;
  DateTime? lastRegisteredAt;

  /// The Bangla permission dialog was shown once (whatever the answer): never again.
  bool permissionAsked;

  static const _fileName = 'push_state.json';

  static Future<File> _file() async {
    final dir = await getApplicationSupportDirectory();
    return File('${dir.path}/$_fileName');
  }

  static Future<PushState> load() async {
    try {
      final file = await _file();
      if (!await file.exists()) return PushState();
      final json = jsonDecode(await file.readAsString());
      if (json is! Map<String, dynamic>) return PushState();
      final at = json['lastRegisteredAt'];
      return PushState(
        lastToken: json['lastToken'] is String ? json['lastToken'] as String : null,
        lastRegisteredAt: at is String ? DateTime.tryParse(at) : null,
        permissionAsked: json['permissionAsked'] == true,
      );
    } catch (_) {
      return PushState();
    }
  }

  Future<void> save() async {
    try {
      final file = await _file();
      await file.writeAsString(
        jsonEncode({
          'lastToken': lastToken,
          'lastRegisteredAt': lastRegisteredAt?.toUtc().toIso8601String(),
          'permissionAsked': permissionAsked,
        }),
        flush: true,
      );
    } catch (_) {
      // Worst case the app registers again on the next page: harmless.
    }
  }

  /// Logout / login page: the next logged-in page must register again (maybe another user).
  Future<void> forgetRegistration() async {
    if (lastToken == null && lastRegisteredAt == null) return;
    lastToken = null;
    lastRegisteredAt = null;
    await save();
  }
}
