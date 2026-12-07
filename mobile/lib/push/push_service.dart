import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:firebase_core/firebase_core.dart';
import 'package:firebase_messaging/firebase_messaging.dart';
import 'package:flutter_inappwebview/flutter_inappwebview.dart';
import 'package:flutter_local_notifications/flutter_local_notifications.dart';
import 'package:package_info_plus/package_info_plus.dart';

import '../config.dart';
import '../debug_log.dart';
import '../navigation/url_policy.dart';
import '../security/pinned_http.dart';
import '../strings.dart';
import '../theme.dart';
import 'push_rules.dart';
import 'push_state.dart';

/// Asks the user the Bangla permission question; true = "অনুমতি দিন".
typedef AskPermission = Future<bool?> Function();

/// v1.26 (SPEC.md §6.5, §15): push notifications.
///
/// - Firebase from android/app/google-services.json; without it (or on any init error) push is
///   simply off and the rest of the app works.
/// - Registration: POST {BASE_URL}/api/v1/devices with the pinned client and the WebView's cookies
///   (+ Origin = BASE_URL, the backend's CSRF rule), after a logged-in page and on token refresh;
///   at most once a day unless the token changes; 401 / errors are ignored silently.
/// - Permission (Android 13+): our Bangla dialog once, after login; a "no" is never asked again.
/// - Display: channel "meetings"; while the app is open the message is shown by
///   flutter_local_notifications (Android does not show it itself then).
/// - Tap: `data.url` (a path, or https on ALLOWED_HOSTS) opens in the WebView ([opens]).
class PushService {
  PushService._();

  static final PushService instance = PushService._();

  static const String channelId = 'meetings';
  static const String _icon = 'ic_stat_bbs';
  static const String _devicesPath = '/api/v1/devices';
  static const String _mePath = '/api/v1/auth/me';
  static const Duration _debounce = Duration(seconds: 2);

  static const AndroidNotificationChannel _channel = AndroidNotificationChannel(
    channelId,
    S.pushChannelName,
    description: S.pushChannelDescription,
    importance: Importance.high,
  );

  final FlutterLocalNotificationsPlugin _local = FlutterLocalNotificationsPlugin();
  final StreamController<Uri> _opens = StreamController<Uri>.broadcast();

  bool _ready = false;
  bool _busy = false;
  PushState _state = PushState();
  String _appVersion = '';
  Uri? _pendingOpen;
  Timer? _pageTimer;
  int _nextId = 0;

  /// Notification taps while the app runs: the WebView loads the URL.
  Stream<Uri> get opens => _opens.stream;

  /// A tap that started the app (before the WebView existed); null when none.
  Uri? takePendingOpen() {
    final uri = _pendingOpen;
    _pendingOpen = null;
    return uri;
  }

  // ---------------------------------------------------------------- start

  Future<void> init() async {
    try {
      await Firebase.initializeApp();
    } catch (error) {
      bbsLog('push off: Firebase init failed (${error.runtimeType})');
      return;
    }
    try {
      _state = await PushState.load();
      _appVersion = (await PackageInfo.fromPlatform()).version;

      await _local.initialize(
        settings: const InitializationSettings(android: AndroidInitializationSettings(_icon)),
        onDidReceiveNotificationResponse: (response) => _open(response.payload),
      );
      await _local
          .resolvePlatformSpecificImplementation<AndroidFlutterLocalNotificationsPlugin>()
          ?.createNotificationChannel(_channel);

      // App started by a tap: on a local notification, or on a push while the app was closed.
      final launch = await _local.getNotificationAppLaunchDetails();
      if (launch?.didNotificationLaunchApp ?? false) {
        _pendingOpen = notificationTarget(launch!.notificationResponse?.payload);
      }
      final initial = await FirebaseMessaging.instance.getInitialMessage();
      if (initial != null) _pendingOpen = notificationTarget(initial.data['url']);

      FirebaseMessaging.onMessage.listen((m) => unawaited(_showForeground(m)));
      FirebaseMessaging.onMessageOpenedApp.listen((m) => _open(m.data['url']));
      // FCM registration tokens on purpose: the backend sends with firebase-admin
      // sendEachForMulticast({ tokens }); the newer register()/onRegistered API hands out
      // installation ids for a different send path the server does not use.
      // ignore: deprecated_member_use
      FirebaseMessaging.instance.onTokenRefresh.listen(
        (token) => unawaited(_onTokenRefresh(token)),
      );
      _ready = true;
      bbsLog('push ready');
    } catch (error) {
      bbsLog('push off: setup failed (${error.runtimeType})');
    }
  }

  // ---------------------------------------------------------------- pages

  /// Called on every page load / in-page navigation of the WebView (debounced).
  void onPageShown(Uri? url, AskPermission askUser) {
    if (!_ready || url == null || !isAppUrl(url)) return;
    _pageTimer?.cancel();
    _pageTimer = Timer(_debounce, () => unawaited(_afterPage(url, askUser)));
  }

  Future<void> _afterPage(Uri url, AskPermission askUser) async {
    if (_busy) return;
    _busy = true;
    try {
      switch (pageKindOf(url)) {
        case PageKind.login:
          // Whoever logs in next may be someone else: register again after the login.
          await _state.forgetRegistration();
          return;
        case PageKind.public:
          return;
        case PageKind.app:
          break;
      }
      if (!await _allowed(askUser)) return;
      final token = await _token();
      if (token != null) await _registerIfDue(token);
    } catch (error) {
      bbsLog('push page check failed (${error.runtimeType})');
    } finally {
      _busy = false;
    }
  }

  static bool _granted(NotificationSettings s) =>
      s.authorizationStatus == AuthorizationStatus.authorized ||
      s.authorizationStatus == AuthorizationStatus.provisional;

  /// Notifications allowed? Shows our dialog once (logged in, never asked before).
  Future<bool> _allowed(AskPermission askUser) async {
    final messaging = FirebaseMessaging.instance;
    final settings = await messaging.getNotificationSettings();
    if (_granted(settings)) return true;
    if (settings.authorizationStatus != AuthorizationStatus.notDetermined) return false;
    if (_state.permissionAsked) return false; // "পরে" / "no" earlier: never nag
    if (!await _loggedIn()) return false;
    _state.permissionAsked = true;
    await _state.save();
    if (await askUser() != true) return false;
    return _granted(await messaging.requestPermission());
  }

  Future<String?> _token() async {
    try {
      // ignore: deprecated_member_use (FCM registration token, see init())
      final token = await FirebaseMessaging.instance.getToken().timeout(
        const Duration(seconds: 15),
      );
      return (token == null || token.isEmpty) ? null : token;
    } catch (error) {
      bbsLog('push token unavailable (${error.runtimeType})');
      return null;
    }
  }

  Future<void> _onTokenRefresh(String token) async {
    try {
      if (!_granted(await FirebaseMessaging.instance.getNotificationSettings())) return;
      await _registerIfDue(token);
    } catch (error) {
      bbsLog('push token refresh failed (${error.runtimeType})');
    }
  }

  // ---------------------------------------------------------------- server

  Future<void> _registerIfDue(String token) async {
    if (!registrationDue(
      token: token,
      now: DateTime.now(),
      lastToken: _state.lastToken,
      lastRegisteredAt: _state.lastRegisteredAt,
    )) {
      return;
    }
    final url = AppConfig.baseUri.resolve(_devicesPath);
    final response = await PinnedHttp.post(
      url,
      headers: {
        ...await _sessionHeaders(url),
        HttpHeaders.contentTypeHeader: 'application/json',
        HttpHeaders.acceptHeader: 'application/json',
      },
      body: jsonEncode({
        'token': token,
        'platform': 'android',
        if (_appVersion.isNotEmpty) 'appVersion': _appVersion,
      }),
    );
    await response.drain<void>();
    bbsLog('push register: HTTP ${response.statusCode}');
    if (response.statusCode == HttpStatus.noContent || response.statusCode == HttpStatus.ok) {
      _state.lastToken = token;
      _state.lastRegisteredAt = DateTime.now();
      await _state.save();
    }
    // 401 (not logged in / session expired) and other errors: silently try again on a later page.
  }

  Future<bool> _loggedIn() async {
    final url = AppConfig.baseUri.resolve(_mePath);
    final response = await PinnedHttp.get(url, headers: await _sessionHeaders(url));
    await response.drain<void>();
    return response.statusCode == HttpStatus.ok;
  }

  /// The WebView's cookies for [url] and the website's origin (CSRF check of the backend).
  static Future<Map<String, String>> _sessionHeaders(Uri url) async {
    final cookies = await CookieManager.instance().getCookies(url: WebUri.uri(url));
    final header = cookies
        .where((c) => c.name.isNotEmpty)
        .map((c) => '${c.name}=${c.value}')
        .join('; ');
    return {
      if (header.isNotEmpty) HttpHeaders.cookieHeader: header,
      'Origin': AppConfig.baseUri.origin,
    };
  }

  // ---------------------------------------------------------------- website logout

  /// For the website's logout (bridge handler getPushToken): the token, and forget that it was
  /// registered so the next login registers again.
  Future<String?> tokenForLogout() async {
    if (!_ready) return null;
    final token = await _token();
    await _state.forgetRegistration();
    return token;
  }

  // ---------------------------------------------------------------- display + taps

  Future<void> _showForeground(RemoteMessage message) async {
    final title = message.notification?.title;
    final body = message.notification?.body;
    if (title == null && body == null) return;
    _nextId = (_nextId + 1) & 0x7fffffff;
    await _local.show(
      id: _nextId,
      title: title,
      body: body,
      notificationDetails: NotificationDetails(
        android: AndroidNotificationDetails(
          _channel.id,
          _channel.name,
          channelDescription: _channel.description,
          importance: Importance.high,
          priority: Priority.high,
          icon: _icon,
          color: AppTheme.primary,
          styleInformation: BigTextStyleInformation(body ?? ''),
        ),
      ),
      payload: message.data['url'],
    );
  }

  void _open(String? raw) {
    final target = notificationTarget(raw);
    bbsLog('push tap → ${describeUrl(target)}');
    if (target == null) return; // not ours: stay where we are
    if (_opens.hasListener) {
      _opens.add(target);
    } else {
      _pendingOpen = target;
    }
  }
}
