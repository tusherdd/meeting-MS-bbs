import 'dart:io';

import 'package:bbs_meeting/offline/offline_format.dart';
import 'package:bbs_meeting/offline/offline_models.dart';
import 'package:bbs_meeting/offline/offline_rules.dart';
import 'package:bbs_meeting/offline/offline_store.dart';
import 'package:bbs_meeting/offline/offline_sync.dart';
import 'package:flutter_test/flutter_test.dart';

/// v1.27 part C (SPEC.md §15): offline meeting copy — parsing, Bangla formatting, when it is
/// fetched, and that it is deleted on logout, on the login page and when another user logs in.
Map<String, Object?> meetingJson(String id, String date, {String start = '10:00', String status = 'SCHEDULED'}) => {
  'id': id,
  'title': 'সভা $id',
  'date': date,
  'startTime': start,
  'endTime': '10:45',
  'venue': 'সভাকক্ষ',
  'status': status,
  'chair': {'name': 'সভাপতি', 'designation': 'পরিচালক'},
  'organizer': {'name': 'আয়োজক', 'designation': null},
  'members': [
    {'name': 'সদস্য ১', 'designation': 'উপপরিচালক'},
    {'designation': 'নাম ছাড়া'}, // broken: skipped
  ],
  'agenda': 'ক) অগ্রগতি',
  'updatedAt': '2026-12-01T00:00:00.000Z',
};

Map<String, Object?> serverJson(String userId, List<Map<String, Object?>> meetings) => {
  'userId': userId,
  'generatedAt': '2026-12-10T04:00:00.000Z',
  'from': '2026-12-03',
  'to': '2027-01-09',
  'truncated': false,
  'meetings': meetings,
};

void main() {
  group('models', () {
    test('server answer → snapshot; broken items skipped; stored round trip', () {
      final now = DateTime.utc(2026, 12, 10, 4);
      final snapshot = OfflineSnapshot.fromServer(
        serverJson('u1', [
          meetingJson('a', '2026-12-10'),
          {'id': 'x', 'title': 'no date'},
          meetingJson('b', '10-12-2026'), // wrong date format
        ]),
        now,
      )!;
      expect(snapshot.userId, 'u1');
      expect(snapshot.syncedAt, now);
      expect(snapshot.meetings.map((m) => m.id), ['a']);
      final m = snapshot.meetings.single;
      expect(m.members.map((p) => p.name), ['সদস্য ১']);
      expect(m.organizer.designation, isNull);
      expect(m.chair!.name, 'সভাপতি');

      final again = OfflineSnapshot.fromStored(snapshot.toJson())!;
      expect(again.userId, 'u1');
      expect(again.syncedAt, now);
      expect(again.meetings.single.toJson(), m.toJson());
    });

    test('not the expected shape → null', () {
      final now = DateTime.now();
      expect(OfflineSnapshot.fromServer(null, now), isNull);
      expect(OfflineSnapshot.fromServer({'meetings': []}, now), isNull);
      expect(OfflineSnapshot.fromServer({'userId': 'u', 'meetings': 'x'}, now), isNull);
      expect(OfflineSnapshot.fromStored({'userId': 'u', 'meetings': []}), isNull); // no syncedAt
    });
  });

  group('Bangla formatting (like the website)', () {
    test('digits, dates, weekdays, 12-hour times', () {
      expect(bnDigits('2026-12-10 10:30'), '২০২৬-১২-১০ ১০:৩০');
      expect(formatDate('2026-12-15'), '১৫ ডিসেম্বর ২০২৬');
      expect(formatDateWithWeekday('2026-12-15'), 'মঙ্গলবার, ১৫ ডিসেম্বর ২০২৬');
      expect(formatTime('10:30'), '১০:৩০ $bnAm');
      expect(formatTime('00:05'), '১২:০৫ $bnAm');
      expect(formatTime('12:00'), '১২:০০ $bnPm');
      expect(formatTime('14:05'), '২:০৫ $bnPm');
      expect(formatTimeRange('10:00', '10:45'), '১০:০০ $bnAm – ১০:৪৫ $bnAm');
    });

    test('sync time and today on the Dhaka clock (UTC+6)', () {
      final at = DateTime.utc(2026, 12, 10, 8, 15); // 14:15 in Dhaka
      expect(formatSyncTime(at), '১০ ডিসেম্বর ২০২৬, ২:১৫ $bnPm');
      // 19:30 UTC on the 9th is already the 10th in Dhaka.
      expect(dhakaDateKey(DateTime.utc(2026, 12, 9, 19, 30)), '2026-12-10');
    });

    test('day headings: আজ, আগামীকাল, then the date', () {
      expect(dayLabel('2026-12-10', '2026-12-10'), 'আজ');
      expect(dayLabel('2026-12-11', '2026-12-10'), 'আগামীকাল');
      expect(dayLabel('2027-01-01', '2026-12-31'), 'আগামীকাল');
      expect(dayLabel('2026-12-15', '2026-12-10'), 'মঙ্গলবার, ১৫ ডিসেম্বর ২০২৬');
    });

    test('groups: today and later first (ascending), then the past (newest first), by time inside', () {
      final meetings = [
        for (final j in [
          meetingJson('late', '2026-12-10', start: '15:00'),
          meetingJson('early', '2026-12-10', start: '09:00'),
          meetingJson('next', '2026-12-12'),
          meetingJson('old', '2026-12-04'),
          meetingJson('yesterday', '2026-12-09'),
        ])
          OfflineMeeting.fromJson(j)!,
      ];
      final groups = groupByDay(meetings, '2026-12-10');
      expect(groups.upcoming.map((g) => g.date), ['2026-12-10', '2026-12-12']);
      expect(groups.upcoming.first.meetings.map((m) => m.id), ['early', 'late']);
      expect(groups.past.map((g) => g.date), ['2026-12-09', '2026-12-04']);
    });

    test('status words and person lines', () {
      expect(statusLabel('SCHEDULED'), 'চলমান');
      expect(statusLabel('CANCELLED'), 'বাতিল');
      expect(statusLabel('COMPLETED'), 'সম্পন্ন');
      expect(personLine(const OfflinePerson('ক', 'খ')), 'ক, খ');
      expect(personLine(const OfflinePerson('ক', null)), 'ক');
    });
  });

  group('rules', () {
    test('login page clears, public pages do nothing, logged-in pages sync', () {
      expect(offlineActionFor(Uri.parse('https://h/login')), OfflineAction.clear);
      expect(offlineActionFor(Uri.parse('https://h/login/')), OfflineAction.clear);
      expect(offlineActionFor(Uri.parse('https://h/')), OfflineAction.none);
      expect(offlineActionFor(Uri.parse('https://h/forgot-password')), OfflineAction.none);
      expect(offlineActionFor(Uri.parse('https://h/dashboard')), OfflineAction.sync);
      expect(offlineActionFor(Uri.parse('https://h/meetings/abc')), OfflineAction.sync);
    });

    test('at most every 15 minutes; the clock moving back counts as due', () {
      final t = DateTime(2026, 12, 10, 10);
      expect(offlineSyncDue(now: t), isTrue);
      expect(offlineSyncDue(now: t, lastAttempt: t.subtract(const Duration(minutes: 14))), isFalse);
      expect(offlineSyncDue(now: t, lastAttempt: t.subtract(const Duration(minutes: 15))), isTrue);
      expect(offlineSyncDue(now: t, lastAttempt: t.add(const Duration(minutes: 1))), isTrue);
    });
  });

  group('OfflineSync with an app-private folder', () {
    late Directory dir;
    late OfflineStore store;
    late List<OfflineFetch> answers;
    late int fetches;
    late OfflineSync sync;
    final dashboard = Uri.parse('https://203.112.218.75:8443/dashboard');
    final login = Uri.parse('https://203.112.218.75:8443/login');
    final t0 = DateTime(2026, 12, 10, 10);

    setUp(() async {
      dir = await Directory.systemTemp.createTemp('bbs_offline_test');
      store = OfflineStore(directory: () async => dir);
      answers = [];
      fetches = 0;
      sync = OfflineSync(
        store: store,
        fetch: () async {
          fetches++;
          return answers.removeAt(0);
        },
      );
    });

    tearDown(() => dir.delete(recursive: true));

    File stored() => File('${dir.path}/${OfflineStore.fileName}');

    test('a logged-in page stores the copy; again only after 15 minutes', () async {
      answers.add(OfflineFetch(200, serverJson('u1', [meetingJson('a', '2026-12-10')])));
      await sync.handlePage(dashboard, now: t0);
      expect(fetches, 1);
      expect(sync.hasData.value, isTrue);
      expect((await store.load())!.meetings.single.id, 'a');

      await sync.handlePage(dashboard, now: t0.add(const Duration(minutes: 10)));
      expect(fetches, 1);

      answers.add(OfflineFetch(200, serverJson('u1', [meetingJson('b', '2026-12-11')])));
      await sync.handlePage(dashboard, now: t0.add(const Duration(minutes: 15)));
      expect(fetches, 2);
      expect((await store.load())!.meetings.single.id, 'b');
    });

    test('the login page deletes the copy (logout, session end)', () async {
      answers.add(OfflineFetch(200, serverJson('u1', [meetingJson('a', '2026-12-10')])));
      await sync.handlePage(dashboard, now: t0);
      expect(stored().existsSync(), isTrue);

      await sync.handlePage(login, now: t0);
      expect(stored().existsSync(), isFalse);
      expect(await store.load(), isNull);
      expect(sync.hasData.value, isFalse);
    });

    test('logout (the website\'s getPushToken call) deletes the copy', () async {
      answers.add(OfflineFetch(200, serverJson('u1', [meetingJson('a', '2026-12-10')])));
      await sync.handlePage(dashboard, now: t0);
      await sync.clear();
      expect(stored().existsSync(), isFalse);
      expect(sync.hasData.value, isFalse);
    });

    test('after a clear the next logged-in page fetches at once (no 15-minute wait)', () async {
      answers.add(OfflineFetch(200, serverJson('u1', [meetingJson('a', '2026-12-10')])));
      await sync.handlePage(dashboard, now: t0);
      await sync.handlePage(login, now: t0.add(const Duration(minutes: 1)));
      answers.add(OfflineFetch(200, serverJson('u2', [meetingJson('z', '2026-12-10')])));
      await sync.handlePage(dashboard, now: t0.add(const Duration(minutes: 2)));
      expect(fetches, 2);
      expect((await store.load())!.userId, 'u2');
    });

    test('another user: the old copy is replaced, none of its meetings stay', () async {
      answers.add(OfflineFetch(200, serverJson('u1', [meetingJson('a', '2026-12-10')])));
      await sync.handlePage(dashboard, now: t0);
      // No login page seen (e.g. the session cookie changed): the server says it is u2 now.
      answers.add(OfflineFetch(200, serverJson('u2', [meetingJson('z', '2026-12-12')])));
      await sync.syncIfDue(now: t0.add(const Duration(minutes: 20)));
      final copy = (await store.load())!;
      expect(copy.userId, 'u2');
      expect(copy.meetings.map((m) => m.id), ['z']);
      expect(stored().readAsStringSync(), isNot(contains('সভা a')));
    });

    test('401 or a broken answer keeps the stored copy', () async {
      answers.add(OfflineFetch(200, serverJson('u1', [meetingJson('a', '2026-12-10')])));
      await sync.handlePage(dashboard, now: t0);
      answers.add(const OfflineFetch(401, null));
      await sync.syncIfDue(now: t0.add(const Duration(minutes: 30)));
      answers.add(const OfflineFetch(200, {'unexpected': true}));
      await sync.syncIfDue(now: t0.add(const Duration(minutes: 60)));
      expect((await store.load())!.meetings.single.id, 'a');
      expect(sync.hasData.value, isTrue);
    });

    test('public pages fetch nothing; resume fetches only after a logged-in page', () async {
      await sync.handlePage(Uri.parse('https://203.112.218.75:8443/forgot-password'), now: t0);
      await sync.onResume(now: t0);
      expect(fetches, 0);

      answers.add(OfflineFetch(200, serverJson('u1', [])));
      await sync.handlePage(dashboard, now: t0);
      answers.add(OfflineFetch(200, serverJson('u1', [meetingJson('a', '2026-12-10')])));
      await sync.onResume(now: t0.add(const Duration(seconds: 30)));
      expect(fetches, 1); // under a minute
      await sync.onResume(now: t0.add(const Duration(minutes: 2)));
      expect(fetches, 2);
    });

    test('a stored copy with no meetings still counts as data; init reads it', () async {
      answers.add(OfflineFetch(200, serverJson('u1', [])));
      await sync.handlePage(dashboard, now: t0);
      final fresh = OfflineSync(store: store, fetch: () async => const OfflineFetch(500, null));
      await fresh.init();
      expect(fresh.hasData.value, isTrue);
    });
  });
}
