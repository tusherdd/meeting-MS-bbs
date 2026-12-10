/// v1.27 part C (SPEC.md §15): the offline copy of the user's meetings, as GET
/// /api/v1/me/offline-meetings returns it (backend `offline-meetings.dto.ts`). Pure, unit-tested.
library;

final RegExp _date = RegExp(r'^\d{4}-\d{2}-\d{2}$');
final RegExp _time = RegExp(r'^\d{2}:\d{2}$');

String? _string(Object? value) => value is String && value.trim().isNotEmpty ? value : null;

/// A person: name and designation only (the server sends no phone, email or id).
class OfflinePerson {
  const OfflinePerson(this.name, this.designation);

  final String name;
  final String? designation;

  static OfflinePerson? fromJson(Object? json) {
    if (json is! Map) return null;
    final name = _string(json['name']);
    if (name == null) return null;
    return OfflinePerson(name, _string(json['designation']));
  }

  Map<String, Object?> toJson() => {'name': name, 'designation': designation};
}

class OfflineMeeting {
  const OfflineMeeting({
    required this.id,
    required this.title,
    required this.date,
    required this.startTime,
    required this.endTime,
    required this.status,
    required this.organizer,
    this.venue,
    this.chair,
    this.members = const [],
    this.agenda,
    this.updatedAt,
  });

  final String id;
  final String title;

  /// Asia/Dhaka date "YYYY-MM-DD".
  final String date;

  /// Asia/Dhaka "HH:mm".
  final String startTime;
  final String endTime;
  final String? venue;

  /// SCHEDULED, CANCELLED or COMPLETED.
  final String status;
  final OfflinePerson? chair;
  final OfflinePerson organizer;
  final List<OfflinePerson> members;
  final String? agenda;
  final String? updatedAt;

  bool get cancelled => status == 'CANCELLED';

  /// Null when a required field is missing or malformed (the item is skipped).
  static OfflineMeeting? fromJson(Object? json) {
    if (json is! Map) return null;
    final id = _string(json['id']);
    final title = _string(json['title']);
    final date = _string(json['date']);
    final start = _string(json['startTime']);
    final end = _string(json['endTime']);
    final status = _string(json['status']);
    final organizer = OfflinePerson.fromJson(json['organizer']);
    if (id == null || title == null || status == null || organizer == null) return null;
    if (date == null || !_date.hasMatch(date)) return null;
    if (start == null || !_time.hasMatch(start) || end == null || !_time.hasMatch(end)) return null;
    final members = json['members'];
    return OfflineMeeting(
      id: id,
      title: title,
      date: date,
      startTime: start,
      endTime: end,
      status: status,
      organizer: organizer,
      venue: _string(json['venue']),
      chair: OfflinePerson.fromJson(json['chair']),
      members: members is List
          ? members.map(OfflinePerson.fromJson).whereType<OfflinePerson>().toList()
          : const [],
      agenda: _string(json['agenda']),
      updatedAt: _string(json['updatedAt']),
    );
  }

  Map<String, Object?> toJson() => {
    'id': id,
    'title': title,
    'date': date,
    'startTime': startTime,
    'endTime': endTime,
    'venue': venue,
    'status': status,
    'chair': chair?.toJson(),
    'organizer': organizer.toJson(),
    'members': [for (final m in members) m.toJson()],
    'agenda': agenda,
    'updatedAt': updatedAt,
  };
}

/// What is stored on the phone: whose copy, when it was fetched, the meetings.
class OfflineSnapshot {
  const OfflineSnapshot({required this.userId, required this.syncedAt, required this.meetings});

  final String userId;

  /// When the app received this copy (the phone's clock).
  final DateTime syncedAt;
  final List<OfflineMeeting> meetings;

  /// The server's answer; null when it is not the expected shape.
  static OfflineSnapshot? fromServer(Object? json, DateTime now) {
    if (json is! Map) return null;
    final userId = _string(json['userId']);
    final meetings = json['meetings'];
    if (userId == null || meetings is! List) return null;
    return OfflineSnapshot(
      userId: userId,
      syncedAt: now,
      meetings: meetings.map(OfflineMeeting.fromJson).whereType<OfflineMeeting>().toList(),
    );
  }

  /// The stored file; null when it is broken (then it is treated as no data).
  static OfflineSnapshot? fromStored(Object? json) {
    if (json is! Map) return null;
    final syncedAt = json['syncedAt'];
    final at = syncedAt is String ? DateTime.tryParse(syncedAt) : null;
    if (at == null) return null;
    final snapshot = fromServer(json, at);
    return snapshot;
  }

  Map<String, Object?> toJson() => {
    'version': 1,
    'userId': userId,
    'syncedAt': syncedAt.toUtc().toIso8601String(),
    'meetings': [for (final m in meetings) m.toJson()],
  };
}
