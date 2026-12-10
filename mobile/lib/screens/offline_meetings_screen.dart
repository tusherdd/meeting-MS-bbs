import 'package:material_ui/material_ui.dart';

import '../offline/offline_format.dart';
import '../offline/offline_models.dart';
import '../strings.dart';
import '../theme.dart';

/// Called by "আবার চেষ্টা করুন" and pull-to-refresh: true when the connection is back (the shell
/// then closes these screens and loads the live website), false when still offline.
typedef OfflineRetry = Future<bool> Function();

/// v1.27 part C (SPEC.md §15): the stored meetings, grouped by day, when there is no internet.
/// Native Bangla screen, text only (no icons).
class OfflineMeetingsScreen extends StatelessWidget {
  const OfflineMeetingsScreen({super.key, required this.snapshot, required this.onRetry, this.now});

  final OfflineSnapshot snapshot;
  final OfflineRetry onRetry;

  /// For tests; null = the phone's clock.
  final DateTime? now;

  @override
  Widget build(BuildContext context) {
    final today = dhakaDateKey(now ?? DateTime.now());
    final groups = groupByDay(snapshot.meetings, today);
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text(S.savedTitle)),
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          OfflineBanner(syncedAt: snapshot.syncedAt),
          Expanded(
            child: RefreshIndicator(
              color: AppTheme.primary,
              onRefresh: () => _retry(context),
              child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.fromLTRB(16, 8, 16, 24),
                children: [
                  if (snapshot.meetings.isEmpty)
                    Padding(
                      padding: const EdgeInsets.symmetric(vertical: 32),
                      child: Text(S.savedEmpty, textAlign: TextAlign.center, style: theme.textTheme.bodyLarge),
                    ),
                  for (final group in groups.upcoming) ..._day(context, group, today),
                  if (groups.past.isNotEmpty) ...[
                    _SectionTitle(S.earlierMeetings),
                    for (final group in groups.past) ..._day(context, group, today),
                  ],
                  const SizedBox(height: 16),
                  FilledButton(onPressed: () => _retry(context), child: const Text(S.retry)),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }

  List<Widget> _day(BuildContext context, DayGroup group, String today) => [
    _DayTitle(dayLabel(group.date, today)),
    for (final meeting in group.meetings)
      _MeetingCard(
        meeting: meeting,
        onTap: () => Navigator.of(context).push(
          MaterialPageRoute<void>(
            builder: (_) => OfflineMeetingDetailScreen(
              meeting: meeting,
              syncedAt: snapshot.syncedAt,
              onRetry: onRetry,
            ),
          ),
        ),
      ),
  ];

  Future<void> _retry(BuildContext context) => retryOrSay(context, onRetry);
}

/// Runs [onRetry]; still offline → a short Bangla message.
Future<void> retryOrSay(BuildContext context, OfflineRetry onRetry) async {
  final messenger = ScaffoldMessenger.maybeOf(context);
  if (await onRetry()) return;
  messenger
    ?..hideCurrentSnackBar()
    ..showSnackBar(const SnackBar(content: Text(S.stillOffline)));
}

/// "অফলাইন — শেষ হালনাগাদ: (date time)" on top of both offline screens.
class OfflineBanner extends StatelessWidget {
  const OfflineBanner({super.key, required this.syncedAt});

  final DateTime syncedAt;

  @override
  Widget build(BuildContext context) {
    return Semantics(
      liveRegion: true,
      child: ColoredBox(
        color: AppTheme.infoTint,
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 16, vertical: 10),
          child: Text(
            S.offlineBanner(formatSyncTime(syncedAt)),
            style: Theme.of(context).textTheme.bodyMedium?.copyWith(color: AppTheme.text),
          ),
        ),
      ),
    );
  }
}

class _SectionTitle extends StatelessWidget {
  const _SectionTitle(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 24, bottom: 4),
    child: Text(text, style: Theme.of(context).textTheme.titleMedium?.copyWith(color: AppTheme.mutedText)),
  );
}

class _DayTitle extends StatelessWidget {
  const _DayTitle(this.text);
  final String text;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.only(top: 16, bottom: 8),
    child: Text(
      text,
      style: Theme.of(context).textTheme.titleMedium?.copyWith(fontWeight: FontWeight.w600),
    ),
  );
}

/// The status as a small outlined label (red for cancelled, green otherwise).
class StatusChip extends StatelessWidget {
  const StatusChip({super.key, required this.status});
  final String status;

  @override
  Widget build(BuildContext context) {
    final color = status == 'CANCELLED'
        ? AppTheme.danger
        : status == 'COMPLETED'
        ? AppTheme.mutedText
        : AppTheme.primary;
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
      decoration: BoxDecoration(
        border: Border.all(color: color),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Text(statusLabel(status), style: TextStyle(color: color, fontSize: 13)),
    );
  }
}

class _MeetingCard extends StatelessWidget {
  const _MeetingCard({required this.meeting, required this.onTap});

  final OfflineMeeting meeting;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    final muted = theme.textTheme.bodyMedium?.copyWith(color: AppTheme.mutedText);
    return Card(
      margin: const EdgeInsets.only(bottom: 8),
      clipBehavior: Clip.antiAlias,
      child: InkWell(
        onTap: onTap,
        child: Padding(
          padding: const EdgeInsets.all(12),
          child: Column(
            crossAxisAlignment: CrossAxisAlignment.start,
            children: [
              Row(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Expanded(
                    child: Text(
                      meeting.title,
                      style: theme.textTheme.titleMedium?.copyWith(
                        decoration: meeting.cancelled ? TextDecoration.lineThrough : null,
                      ),
                    ),
                  ),
                  const SizedBox(width: 8),
                  StatusChip(status: meeting.status),
                ],
              ),
              const SizedBox(height: 4),
              Text(formatTimeRange(meeting.startTime, meeting.endTime), style: muted),
              if (meeting.venue != null) Text(meeting.venue!, style: muted),
            ],
          ),
        ),
      ),
    );
  }
}

/// One stored meeting: title, date and time, venue, chair, organizer, members, agenda.
class OfflineMeetingDetailScreen extends StatelessWidget {
  const OfflineMeetingDetailScreen({
    super.key,
    required this.meeting,
    required this.syncedAt,
    required this.onRetry,
  });

  final OfflineMeeting meeting;
  final DateTime syncedAt;
  final OfflineRetry onRetry;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Scaffold(
      appBar: AppBar(title: const Text(S.savedTitle)),
      body: Column(
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          OfflineBanner(syncedAt: syncedAt),
          Expanded(
            child: RefreshIndicator(
              color: AppTheme.primary,
              onRefresh: () => retryOrSay(context, onRetry),
              child: ListView(
                physics: const AlwaysScrollableScrollPhysics(),
                padding: const EdgeInsets.fromLTRB(16, 16, 16, 24),
                children: [
                  Text(meeting.title, style: theme.textTheme.titleLarge),
                  const SizedBox(height: 8),
                  Align(alignment: Alignment.centerLeft, child: StatusChip(status: meeting.status)),
                  _Field(
                    S.dateTime,
                    '${formatDateWithWeekday(meeting.date)}\n'
                        '${formatTimeRange(meeting.startTime, meeting.endTime)}',
                  ),
                  _Field(S.venue, meeting.venue ?? S.notGiven),
                  _Field(S.chair, meeting.chair == null ? S.notGiven : personLine(meeting.chair!)),
                  _Field(S.organizer, personLine(meeting.organizer)),
                  _Field(
                    S.members(bnDigits(meeting.members.length)),
                    meeting.members.isEmpty ? S.notGiven : meeting.members.map(personLine).join('\n'),
                  ),
                  _Field(S.agenda, meeting.agenda ?? S.notGiven),
                  const SizedBox(height: 24),
                  FilledButton(onPressed: () => retryOrSay(context, onRetry), child: const Text(S.retry)),
                ],
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _Field extends StatelessWidget {
  const _Field(this.label, this.value);
  final String label;
  final String value;

  @override
  Widget build(BuildContext context) {
    final theme = Theme.of(context);
    return Padding(
      padding: const EdgeInsets.only(top: 16),
      child: Column(
        crossAxisAlignment: CrossAxisAlignment.start,
        children: [
          Text(label, style: theme.textTheme.labelLarge?.copyWith(color: AppTheme.mutedText)),
          const SizedBox(height: 4),
          SelectableText(value, style: theme.textTheme.bodyLarge?.copyWith(color: AppTheme.text)),
        ],
      ),
    );
  }
}
