import 'dart:async';
import 'dart:convert';
import 'dart:io';
import 'dart:typed_data';

import 'package:flutter/foundation.dart';

import '../config.dart';
import '../debug_log.dart';
import '../navigation/url_policy.dart';
import '../security/pinned_http.dart';
import '../security/web_session.dart';
import 'offline_models.dart';
import 'offline_rules.dart';
import 'offline_store.dart';

/// v1.27 part C (SPEC.md §15): keeps the offline copy of the user's meetings.
///
/// - Fetch: GET {BASE_URL}/api/v1/me/offline-meetings with the pinned client and the WebView's
///   cookies, after a logged-in page (debounced, at most every 15 minutes — right after login the
///   copy is empty, so it is fetched at once) and on app resume (at most every minute).
/// - Delete: on the login page, on the website's logout (bridge `getPushToken`, see
///   PushTokenHandler) and when the server says the session belongs to another user than the
///   stored copy (the old copy is deleted before the new one is written).
/// - 401 / network errors: the stored copy stays (it is what the offline screen shows).
class OfflineSync {
  OfflineSync({OfflineStore? store, Future<OfflineFetch> Function()? fetch})
    : _store = store ?? OfflineStore(),
      _fetch = fetch ?? _fetchFromServer;

  static final OfflineSync instance = OfflineSync();

  static const String path = '/api/v1/me/offline-meetings';
  static const Duration _debounce = Duration(seconds: 2);

  final OfflineStore _store;
  final Future<OfflineFetch> Function() _fetch;

  /// True when a stored copy exists (the offline screen shows "সংরক্ষিত সভা দেখুন").
  final ValueNotifier<bool> hasData = ValueNotifier(false);

  DateTime? _lastAttempt;
  bool _lastPageLoggedIn = false;
  bool _busy = false;
  Timer? _pageTimer;

  /// Reads whether a copy exists (app start).
  Future<void> init() async {
    hasData.value = await _store.load() != null;
  }

  Future<OfflineSnapshot?> load() => _store.load();

  /// Every page load / in-page navigation of the WebView.
  void onPageShown(Uri? url) {
    if (url == null || !isAppUrl(url)) return;
    _pageTimer?.cancel();
    _pageTimer = Timer(_debounce, () => unawaited(handlePage(url)));
  }

  /// The page rule without the debounce (unit-tested).
  Future<void> handlePage(Uri url, {DateTime? now}) async {
    switch (offlineActionFor(url)) {
      case OfflineAction.clear:
        _lastPageLoggedIn = false;
        await clear();
      case OfflineAction.none:
        _lastPageLoggedIn = false;
      case OfflineAction.sync:
        _lastPageLoggedIn = true;
        await syncIfDue(now: now ?? DateTime.now());
    }
  }

  /// App resume: fetch again (at most every minute) when the last page was a logged-in page.
  Future<void> onResume({DateTime? now}) async {
    if (!_lastPageLoggedIn) return;
    await syncIfDue(now: now ?? DateTime.now(), interval: offlineResumeInterval);
  }

  Future<void> syncIfDue({required DateTime now, Duration interval = offlineSyncInterval}) async {
    if (_busy || !offlineSyncDue(now: now, lastAttempt: _lastAttempt, interval: interval)) return;
    _busy = true;
    _lastAttempt = now;
    try {
      final result = await _fetch();
      bbsLog('offline sync: HTTP ${result.status}');
      if (result.status != HttpStatus.ok) return; // 401 / errors: keep what is stored
      final snapshot = OfflineSnapshot.fromServer(result.json, now);
      if (snapshot == null) return;
      final stored = await _store.load();
      if (stored != null && stored.userId != snapshot.userId) {
        bbsLog('offline sync: another user — old copy deleted');
        await _store.clear();
      }
      await _store.save(snapshot);
      hasData.value = true;
      bbsLog('offline sync: ${snapshot.meetings.length} meeting(s) stored');
    } catch (error) {
      bbsLog('offline sync failed (${error.runtimeType})');
    } finally {
      _busy = false;
    }
  }

  /// Deletes the copy; the next logged-in page fetches at once.
  Future<void> clear() async {
    _lastAttempt = null;
    await _store.clear();
    hasData.value = false;
    bbsLog('offline copy deleted');
  }

  static Future<OfflineFetch> _fetchFromServer() async {
    final url = AppConfig.baseUri.resolve(path);
    final response = await PinnedHttp.get(
      url,
      headers: {...await webSessionHeaders(url), HttpHeaders.acceptHeader: 'application/json'},
    );
    if (response.statusCode != HttpStatus.ok) {
      await response.drain<void>();
      return OfflineFetch(response.statusCode, null);
    }
    final bytes = BytesBuilder(copy: false);
    await for (final chunk in response) {
      bytes.add(chunk);
      if (bytes.length > offlineMaxResponseBytes) throw const FormatException('response too large');
    }
    return OfflineFetch(HttpStatus.ok, jsonDecode(utf8.decode(bytes.takeBytes())));
  }
}

/// One answer of the endpoint: the HTTP status and, for 200, the decoded JSON.
class OfflineFetch {
  const OfflineFetch(this.status, this.json);
  final int status;
  final Object? json;
}
