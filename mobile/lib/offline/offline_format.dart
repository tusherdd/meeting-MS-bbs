/// v1.27 part C: Bangla dates and times for the offline screens, the same style as the website
/// (frontend/lib/format.ts): Bangla digits, Bangla month and weekday names, 12-hour clock with
/// "পূর্বাহ্ণ" / "অপরাহ্ণ", always the Asia/Dhaka clock (UTC+6, no daylight saving). Pure, unit-tested.
library;

import 'offline_models.dart';

const List<String> _digits = ['০', '১', '২', '৩', '৪', '৫', '৬', '৭', '৮', '৯'];

const List<String> bnMonths = [
  'জানুয়ারি',
  'ফেব্রুয়ারি',
  'মার্চ',
  'এপ্রিল',
  'মে',
  'জুন',
  'জুলাই',
  'আগস্ট',
  'সেপ্টেম্বর',
  'অক্টোবর',
  'নভেম্বর',
  'ডিসেম্বর',
];

/// DateTime.weekday: Monday = 1 … Sunday = 7.
const List<String> bnWeekdays = [
  'সোমবার',
  'মঙ্গলবার',
  'বুধবার',
  'বৃহস্পতিবার',
  'শুক্রবার',
  'শনিবার',
  'রবিবার',
];

const String bnAm = 'পূর্বাহ্ণ';
const String bnPm = 'অপরাহ্ণ';

const Duration dhakaOffset = Duration(hours: 6);

/// "2026-12-10 10:30" → "২০২৬-১২-১০ ১০:৩০"; other characters are kept.
String bnDigits(Object value) =>
    value.toString().replaceAllMapped(RegExp(r'[0-9]'), (m) => _digits[int.parse(m[0]!)]);

/// The Asia/Dhaka wall clock of an instant (as a UTC DateTime holding Dhaka's fields).
DateTime toDhaka(DateTime instant) => instant.toUtc().add(dhakaOffset);

String _two(int v) => v.toString().padLeft(2, '0');

/// Today's Dhaka date "YYYY-MM-DD".
String dhakaDateKey(DateTime now) {
  final d = toDhaka(now);
  return '${d.year}-${_two(d.month)}-${_two(d.day)}';
}

DateTime _day(String key) => DateTime.utc(
  int.parse(key.substring(0, 4)),
  int.parse(key.substring(5, 7)),
  int.parse(key.substring(8, 10)),
);

/// "2026-12-15" → "১৫ ডিসেম্বর ২০২৬".
String formatDate(String key) {
  final d = _day(key);
  return '${bnDigits(d.day)} ${bnMonths[d.month - 1]} ${bnDigits(d.year)}';
}

/// "2026-12-15" → "মঙ্গলবার, ১৫ ডিসেম্বর ২০২৬".
String formatDateWithWeekday(String key) =>
    '${bnWeekdays[_day(key).weekday - 1]}, ${formatDate(key)}';

/// "14:05" → "২:০৫ অপরাহ্ণ", "00:30" → "১২:৩০ পূর্বাহ্ণ".
String formatTime(String hhmm) {
  final hour = int.parse(hhmm.substring(0, 2));
  final minute = hhmm.substring(3, 5);
  final hour12 = hour % 12 == 0 ? 12 : hour % 12;
  return '${bnDigits(hour12)}:${bnDigits(minute)} ${hour < 12 ? bnAm : bnPm}';
}

/// "১০:০০ পূর্বাহ্ণ – ১০:৪৫ পূর্বাহ্ণ".
String formatTimeRange(String start, String end) => '${formatTime(start)} – ${formatTime(end)}';

/// The sync time for the banner: "১০ ডিসেম্বর ২০২৬, ২:১৫ অপরাহ্ণ" (Dhaka clock).
String formatSyncTime(DateTime instant) {
  final d = toDhaka(instant);
  final key = '${d.year}-${_two(d.month)}-${_two(d.day)}';
  return '${formatDate(key)}, ${formatTime('${_two(d.hour)}:${_two(d.minute)}')}';
}

/// Day heading: "আজ", "আগামীকাল", otherwise the date with its weekday.
String dayLabel(String key, String todayKey) {
  if (key == todayKey) return 'আজ';
  final tomorrow = _day(todayKey).add(const Duration(days: 1));
  if (_day(key) == tomorrow) return 'আগামীকাল';
  return formatDateWithWeekday(key);
}

/// The website's status words (messages/bn.ts `meeting.status`).
String statusLabel(String status) => switch (status) {
  'SCHEDULED' => 'চলমান',
  'CANCELLED' => 'বাতিল',
  'COMPLETED' => 'সম্পন্ন',
  _ => status,
};

/// "নাম, পদবি" (or the name alone).
String personLine(OfflinePerson p) =>
    p.designation == null ? p.name : '${p.name}, ${p.designation}';

class DayGroup {
  const DayGroup(this.date, this.meetings);
  final String date;
  final List<OfflineMeeting> meetings;
}

/// Meetings grouped by Dhaka day. Today and later first (ascending), then the past days
/// (most recent first); inside a day by start time.
({List<DayGroup> upcoming, List<DayGroup> past}) groupByDay(
  List<OfflineMeeting> meetings,
  String todayKey,
) {
  final byDay = <String, List<OfflineMeeting>>{};
  for (final m in meetings) {
    byDay.putIfAbsent(m.date, () => []).add(m);
  }
  for (final list in byDay.values) {
    list.sort((a, b) => a.startTime.compareTo(b.startTime));
  }
  final keys = byDay.keys.toList()..sort();
  return (
    upcoming: [for (final k in keys) if (k.compareTo(todayKey) >= 0) DayGroup(k, byDay[k]!)],
    past: [for (final k in keys.reversed) if (k.compareTo(todayKey) < 0) DayGroup(k, byDay[k]!)],
  );
}
