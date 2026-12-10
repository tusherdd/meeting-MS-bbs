/// v1.27 part C (SPEC.md §15): when the offline copy is fetched or deleted. Pure, unit-tested.
library;

import '../push/push_rules.dart';

/// A logged-in page fetches the copy at most this often.
const Duration offlineSyncInterval = Duration(minutes: 15);

/// On app resume the copy is fetched again when the last fetch is at least this old.
const Duration offlineResumeInterval = Duration(minutes: 1);

/// The answer is never larger than this (200 compact meetings are far below it).
const int offlineMaxResponseBytes = 2 * 1024 * 1024;

enum OfflineAction {
  /// The login page: whoever logs in next may be someone else — delete the copy.
  clear,

  /// A logged-in page: fetch when due.
  sync,

  /// A public page: nothing.
  none,
}

OfflineAction offlineActionFor(Uri url) => switch (pageKindOf(url)) {
  PageKind.login => OfflineAction.clear,
  PageKind.public => OfflineAction.none,
  PageKind.app => OfflineAction.sync,
};

/// True when a fetch is due: never fetched, the interval passed, or the clock moved back.
bool offlineSyncDue({required DateTime now, DateTime? lastAttempt, Duration interval = offlineSyncInterval}) {
  if (lastAttempt == null) return true;
  if (lastAttempt.isAfter(now)) return true;
  return now.difference(lastAttempt) >= interval;
}
