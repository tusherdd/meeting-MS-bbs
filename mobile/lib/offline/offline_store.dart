import 'dart:convert';
import 'dart:io';

import 'package:path_provider/path_provider.dart';

import 'offline_models.dart';

/// v1.27 part C (SPEC.md §15): the offline copy in ONE app-private file,
/// `(app support dir)/offline_meetings.json` (Android: /data/data/(app)/files, never shared storage;
/// no backup or device transfer: allowBackup=false + data_extraction_rules.xml). Only the compact
/// meeting data — no notices, attachments or minutes.
class OfflineStore {
  OfflineStore({Future<Directory> Function()? directory})
    : _directory = directory ?? getApplicationSupportDirectory;

  static const String fileName = 'offline_meetings.json';

  final Future<Directory> Function() _directory;

  Future<File> _file() async => File('${(await _directory()).path}/$fileName');

  Future<OfflineSnapshot?> load() async {
    try {
      final file = await _file();
      if (!await file.exists()) return null;
      return OfflineSnapshot.fromStored(jsonDecode(await file.readAsString()));
    } catch (_) {
      return null;
    }
  }

  /// Replaces the stored copy (written to a temp file first, then renamed).
  Future<void> save(OfflineSnapshot snapshot) async {
    final file = await _file();
    final temp = File('${file.path}.tmp');
    await temp.writeAsString(jsonEncode(snapshot.toJson()), flush: true);
    await temp.rename(file.path);
  }

  /// Deletes the copy (logout, login page, another user).
  Future<void> clear() async {
    for (final file in [await _file(), File('${(await _file()).path}.tmp')]) {
      try {
        if (await file.exists()) await file.delete();
      } catch (_) {
        // Next clear() tries again; load() of a half-deleted file gives null.
      }
    }
  }
}
